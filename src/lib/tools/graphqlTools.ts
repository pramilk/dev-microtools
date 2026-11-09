import { type ToolResult, ok, err, messageFrom } from './result';

/**
 * GraphQL formatter, minifier and validator. Pure logic: `graphql` (graphql-js, the
 * reference implementation) is dynamically imported on first use so a visitor to any other
 * tool never downloads it.
 */

export type GraphqlMode = 'format' | 'minify' | 'validate';

/** Bounds the synchronous parse on the main thread. */
export const MAX_INPUT_LENGTH = 500_000;

export interface GraphqlIssue {
  message: string;
  line?: number;
  column?: number;
}

export interface GraphqlTransformed {
  text: string;
  /** Plain-language caveats about what the transform did to the input (e.g. dropped comments). */
  notes: string[];
}

export interface GraphqlValidation {
  valid: boolean;
  /** `schema` for SDL type definitions, `document` for queries/mutations/fragments. */
  kind: 'schema' | 'document';
  /** One-line description of what was found, e.g. "2 operations, 1 fragment". */
  summary: string;
  issues: GraphqlIssue[];
  notes: string[];
}

let graphqlModule: typeof import('graphql') | null = null;
async function loadGraphql(): Promise<typeof import('graphql')> {
  graphqlModule ??= await import('graphql');
  return graphqlModule;
}

function checkInput(input: string, what: string): string | null {
  if (input.trim() === '') return `Enter some GraphQL ${what}.`;
  if (input.length > MAX_INPUT_LENGTH) {
    return `Input is too large to process in the browser (${input.length.toLocaleString()} characters, limit ${MAX_INPUT_LENGTH.toLocaleString()}).`;
  }
  return null;
}

interface LocatedError {
  message: string;
  locations?: ReadonlyArray<{ line: number; column: number }>;
}

function toIssue(error: LocatedError): GraphqlIssue {
  const first = error.locations?.[0];
  // graphql-js prefixes parser errors with "Syntax Error: " — redundant next to our own label.
  const message = error.message.replace(/^Syntax Error:\s*/, '');
  return first ? { message, line: first.line, column: first.column } : { message };
}

function describeIssue(issue: GraphqlIssue): string {
  return issue.line === undefined ? issue.message : `${issue.message} (line ${issue.line}, column ${issue.column})`;
}

function isLocatedError(error: unknown): error is LocatedError {
  return error instanceof Error && 'locations' in error;
}

/** Parses `input`, turning a syntax error into a ToolResult error with a line and column. */
async function parseOrError(input: string) {
  const gql = await loadGraphql();
  try {
    return { ok: true as const, gql, document: gql.parse(input) };
  } catch (error) {
    const issue = isLocatedError(error) ? toIssue(error) : { message: messageFrom(error, 'unknown parse error') };
    return { ok: false as const, issue };
  }
}

/** True if the document's token chain contains `#` comments, which graphql-js drops when printing. */
function hasComments(gql: typeof import('graphql'), document: import('graphql').DocumentNode): boolean {
  for (let token = document.loc?.startToken ?? null; token; token = token.next) {
    if (token.kind === gql.TokenKind.COMMENT) return true;
  }
  return false;
}

const COMMENT_NOTE =
  'Comments (# …) were removed. GraphQL’s printer does not preserve them — copy them across by hand if you need them.';

export async function formatGraphql(input: string): Promise<ToolResult<GraphqlTransformed>> {
  const problem = checkInput(input, 'to format');
  if (problem) return err(problem);

  const parsed = await parseOrError(input);
  if (!parsed.ok) return err(`Could not format this GraphQL: ${describeIssue(parsed.issue)}`);

  const notes = hasComments(parsed.gql, parsed.document) ? [COMMENT_NOTE] : [];
  return ok({ text: parsed.gql.print(parsed.document), notes });
}

export async function minifyGraphql(input: string): Promise<ToolResult<GraphqlTransformed>> {
  const problem = checkInput(input, 'to minify');
  if (problem) return err(problem);

  const parsed = await parseOrError(input);
  if (!parsed.ok) return err(`Could not minify this GraphQL: ${describeIssue(parsed.issue)}`);

  // stripIgnoredCharacters removes whitespace, commas and comments but keeps every token —
  // including block strings — intact, so the minified document is semantically identical.
  const notes = hasComments(parsed.gql, parsed.document) ? ['Comments (# …) were removed.'] : [];
  return ok({ text: parsed.gql.stripIgnoredCharacters(input), notes });
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function summariseDocument(document: import('graphql').DocumentNode): string {
  let operations = 0;
  let fragments = 0;
  for (const definition of document.definitions) {
    if (definition.kind === 'OperationDefinition') operations += 1;
    else if (definition.kind === 'FragmentDefinition') fragments += 1;
  }
  const parts = [plural(operations, 'operation')];
  if (fragments > 0) parts.push(plural(fragments, 'fragment'));
  return parts.join(', ');
}

const NO_QUERY_ROOT = /Query root type must be provided/;

/**
 * Validates GraphQL text.
 *
 *  - Type definitions (SDL) are built into a schema and checked with `validateSchema`.
 *  - Queries, mutations and fragments are checked against `schemaSdl` when one is supplied;
 *    without one, only the rules that need no schema run (unique/known names, fragment
 *    cycles, undefined or unused variables and fragments).
 *
 * A document that parses but breaks a rule is an `ok` result with `valid: false` — only
 * unusable input (empty, too large) is an `err`.
 */
export async function validateGraphql(input: string, schemaSdl = ''): Promise<ToolResult<GraphqlValidation>> {
  const problem = checkInput(input, 'to validate');
  if (problem) return err(problem);
  if (schemaSdl.length > MAX_INPUT_LENGTH) return err('The schema is too large to process in the browser.');

  const parsed = await parseOrError(input);
  if (!parsed.ok) {
    return ok({ valid: false, kind: 'document', summary: 'Syntax error', issues: [parsed.issue], notes: [] });
  }
  const { gql, document } = parsed;

  const hasTypeSystem = document.definitions.some(
    (definition) => gql.isTypeSystemDefinitionNode(definition) || gql.isTypeSystemExtensionNode(definition)
  );
  return hasTypeSystem ? validateSchemaText(gql, input) : validateDocumentText(gql, document, schemaSdl);
}

function validateSchemaText(gql: typeof import('graphql'), sdl: string): ToolResult<GraphqlValidation> {
  let schema: import('graphql').GraphQLSchema;
  try {
    schema = gql.buildSchema(sdl);
  } catch (error) {
    // buildSchema runs the SDL validation rules (unknown types, duplicate names, …) and throws on the first batch.
    const issue = isLocatedError(error) ? toIssue(error) : { message: messageFrom(error, 'invalid schema') };
    return ok({ valid: false, kind: 'schema', summary: 'Invalid schema', issues: [issue], notes: [] });
  }

  const notes: string[] = [];
  const issues: GraphqlIssue[] = [];
  for (const error of gql.validateSchema(schema)) {
    if (NO_QUERY_ROOT.test(error.message)) {
      notes.push('No Query type is defined. That is fine for a schema fragment, but a complete schema needs one.');
      continue;
    }
    issues.push(toIssue(error));
  }

  const typeCount = Object.keys(schema.getTypeMap()).filter((name) => !name.startsWith('__')).length;
  const builtIns = ['String', 'Int', 'Float', 'Boolean', 'ID'];
  const userTypes = Object.keys(schema.getTypeMap()).filter((n) => !n.startsWith('__') && !builtIns.includes(n)).length;
  const roots = [
    schema.getQueryType() ? 'query' : null,
    schema.getMutationType() ? 'mutation' : null,
    schema.getSubscriptionType() ? 'subscription' : null,
  ].filter((value): value is string => value !== null);
  const summary = `${plural(userTypes || typeCount, 'type')}${roots.length > 0 ? ` · roots: ${roots.join(', ')}` : ''}`;

  return ok({ valid: issues.length === 0, kind: 'schema', summary, issues, notes });
}

function validateDocumentText(
  gql: typeof import('graphql'),
  document: import('graphql').DocumentNode,
  schemaSdl: string
): ToolResult<GraphqlValidation> {
  const summary = summariseDocument(document);

  if (schemaSdl.trim() !== '') {
    let schema: import('graphql').GraphQLSchema;
    try {
      schema = gql.buildSchema(schemaSdl);
    } catch (error) {
      const issue = isLocatedError(error) ? toIssue(error) : { message: messageFrom(error, 'invalid schema') };
      return err(`The schema you supplied is not valid: ${describeIssue(issue)}`);
    }
    const issues = gql.validate(schema, document).map(toIssue);
    return ok({ valid: issues.length === 0, kind: 'document', summary, issues, notes: [] });
  }

  // No schema: run only the rules that never consult one, against a throwaway schema.
  const placeholder = gql.buildSchema('type Query { _: Boolean }');
  const issues = gql
    .validate(placeholder, document, [
      gql.ExecutableDefinitionsRule,
      gql.LoneAnonymousOperationRule,
      gql.UniqueOperationNamesRule,
      gql.UniqueFragmentNamesRule,
      gql.KnownFragmentNamesRule,
      gql.NoFragmentCyclesRule,
      gql.NoUnusedFragmentsRule,
      gql.UniqueVariableNamesRule,
      gql.NoUndefinedVariablesRule,
      gql.NoUnusedVariablesRule,
      gql.UniqueArgumentNamesRule,
    ])
    .map(toIssue);
  return ok({
    valid: issues.length === 0,
    kind: 'document',
    summary,
    issues,
    notes: ['No schema supplied, so field and type names were not checked. Paste a schema below to check them too.'],
  });
}
