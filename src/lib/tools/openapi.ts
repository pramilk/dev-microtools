import { type ToolResult, ok, err, messageFrom } from './result';

/**
 * OpenAPI 3.x / Swagger 2.0 reader. Parses JSON or YAML, resolves local `$ref`s (with cycle and
 * size protection) and normalises both versions into one display-oriented model the viewer
 * renders. Pure logic: `js-yaml` is dynamically imported only for YAML input. Nothing is
 * fetched, so external `$ref`s are reported, not followed — which is also what keeps pasted
 * specs private.
 */

export const MAX_INPUT_LENGTH = 5_000_000;

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

/** Guards against `$ref` fan-out: a few self-referencing schemas can expand to millions of nodes. */
const MAX_SCHEMA_NODES = 60_000;
const MAX_SCHEMA_DEPTH = 12;
const MAX_PROPERTIES = 500;

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const strings = (value: unknown): string[] => list(value).filter((v): v is string => typeof v === 'string');

// ------------------------------------------------------------------------ model

export interface SchemaProperty {
  name: string;
  required: boolean;
  node: SchemaNode;
}

export interface SchemaNode {
  type: string;
  format?: string;
  description?: string;
  /** The component name this node was resolved from, e.g. "Pet". */
  refName?: string;
  nullable?: boolean;
  readOnly?: boolean;
  writeOnly?: boolean;
  deprecated?: boolean;
  enum?: string[];
  default?: string;
  example?: string;
  constraints: string[];
  properties?: SchemaProperty[];
  items?: SchemaNode;
  additional?: SchemaNode;
  composed?: { kind: 'oneOf' | 'anyOf'; nodes: SchemaNode[] };
  /** A reference back to a schema already being expanded — shown by name, not expanded again. */
  circular?: boolean;
  /** A `$ref` that could not be resolved (external, or pointing at nothing). */
  unresolved?: boolean;
  /** Expansion stopped early (depth or size limit). */
  truncated?: boolean;
}

export interface ApiMedia {
  mediaType: string;
  schema?: SchemaNode;
  example?: string;
}

export interface ApiParameter {
  name: string;
  in: string;
  required: boolean;
  description?: string;
  deprecated: boolean;
  schema?: SchemaNode;
}

export interface ApiRequestBody {
  description?: string;
  required: boolean;
  content: ApiMedia[];
}

export interface ApiResponse {
  status: string;
  description?: string;
  headers: string[];
  content: ApiMedia[];
}

export interface ApiOperation {
  /** "GET /pets/{id}" — unique within a spec. */
  id: string;
  method: Uppercase<HttpMethod>;
  path: string;
  operationId?: string;
  summary?: string;
  description?: string;
  tags: string[];
  deprecated: boolean;
  parameters: ApiParameter[];
  requestBody?: ApiRequestBody;
  responses: ApiResponse[];
  /** Security scheme names that apply, or ["none"] when explicitly unauthenticated. */
  security: string[];
}

export interface ApiServer {
  url: string;
  description?: string;
}

export interface ApiTag {
  name: string;
  description?: string;
}

export interface ApiSecurityScheme {
  name: string;
  type: string;
  detail?: string;
}

export interface ApiSpec {
  /** "OpenAPI 3.0.3" or "Swagger 2.0". */
  format: string;
  title: string;
  version: string;
  description?: string;
  termsOfService?: string;
  contact?: string;
  license?: string;
  servers: ApiServer[];
  tags: ApiTag[];
  operations: ApiOperation[];
  schemas: { name: string; node: SchemaNode }[];
  securitySchemes: ApiSecurityScheme[];
  warnings: string[];
}

// ------------------------------------------------------------------------ parsing

/** Parses JSON or YAML text into a value. YAML uses the JSON-compatible schema, so dates stay strings. */
export async function parseSpecText(text: string): Promise<ToolResult<unknown>> {
  if (text.trim() === '') return err('Paste an OpenAPI or Swagger document, in JSON or YAML.');
  if (text.length > MAX_INPUT_LENGTH) {
    return err(`This is too large to read in the browser (${text.length.toLocaleString()} characters, limit ${MAX_INPUT_LENGTH.toLocaleString()}).`);
  }

  if (text.trimStart().startsWith('{')) {
    try {
      return ok(JSON.parse(text) as unknown);
    } catch (error) {
      return err(`This is not valid JSON: ${messageFrom(error, 'unknown error')}`);
    }
  }

  try {
    const yaml = await import('js-yaml');
    const value = yaml.load(text, { schema: yaml.JSON_SCHEMA });
    if (!isObj(value)) return err('This is not an OpenAPI document: it should be a YAML or JSON object.');
    return ok(value);
  } catch (error) {
    const first = messageFrom(error, 'unknown error').split('\n')[0] ?? 'unknown error';
    return err(`This is not valid YAML or JSON: ${first}`);
  }
}

// ------------------------------------------------------------------- $ref handling

function resolvePointer(root: unknown, ref: string): unknown {
  if (ref === '#') return root;
  if (!ref.startsWith('#/')) return undefined;
  let node: unknown = root;
  for (const raw of ref.slice(2).split('/')) {
    let key: string;
    try {
      key = decodeURIComponent(raw).replace(/~1/g, '/').replace(/~0/g, '~');
    } catch {
      return undefined;
    }
    if (Array.isArray(node)) node = node[Number(key)];
    else if (isObj(node)) node = node[key];
    else return undefined;
    if (node === undefined) return undefined;
  }
  return node;
}

const refName = (ref: string): string => decodeURIComponent(ref.split('/').pop() ?? ref).replace(/~1/g, '/').replace(/~0/g, '~');

class Converter {
  readonly warnings = new Set<string>();
  private nodes = 0;
  private overBudget = false;

  constructor(readonly root: unknown) {}

  warn(message: string): void {
    this.warnings.add(message);
  }

  /** Follows a chain of `$ref`s (for parameters, responses, request bodies, path items). */
  deref(value: unknown, seen: string[] = []): unknown {
    if (!isObj(value) || typeof value.$ref !== 'string') return value;
    const ref = value.$ref;
    if (!ref.startsWith('#')) {
      this.warn(`External reference "${ref}" is not followed. This viewer works offline, so only references within the document are resolved.`);
      return undefined;
    }
    if (seen.includes(ref)) return undefined;
    const target = resolvePointer(this.root, ref);
    if (target === undefined) {
      this.warn(`The reference "${ref}" does not point to anything in this document.`);
      return undefined;
    }
    return this.deref(target, [...seen, ref]);
  }

  schema(value: unknown, stack: string[] = [], depth = 0): SchemaNode {
    if (value === true) return { type: 'any', constraints: [] };
    if (value === false) return { type: 'never', constraints: [] };
    if (!isObj(value)) return { type: 'any', constraints: [] };

    if (typeof value.$ref === 'string') return this.referenced(value, value.$ref, stack, depth);

    this.nodes += 1;
    if (this.nodes > MAX_SCHEMA_NODES) {
      if (!this.overBudget) {
        this.overBudget = true;
        this.warn('This document is very large or heavily self-referencing, so some schemas are shown only in part.');
      }
      return { type: typeName(value), constraints: [], truncated: true };
    }
    if (depth > MAX_SCHEMA_DEPTH) {
      this.warn(`Some schemas nest more than ${MAX_SCHEMA_DEPTH} levels deep, so they are shown only in part.`);
      return { type: typeName(value), constraints: [], truncated: true };
    }

    const node: SchemaNode = { type: typeName(value), constraints: constraintsOf(value) };
    const format = str(value.format);
    if (format) node.format = format;
    const description = str(value.description);
    if (description) node.description = description;
    if (value.nullable === true || value['x-nullable'] === true) node.nullable = true;
    if (value.readOnly === true) node.readOnly = true;
    if (value.writeOnly === true) node.writeOnly = true;
    if (value.deprecated === true) node.deprecated = true;
    if (Array.isArray(value.enum)) node.enum = value.enum.map((v) => display(v));
    if (value.default !== undefined) node.default = display(value.default);
    const example = value.example !== undefined ? value.example : list(value.examples)[0];
    if (example !== undefined) node.example = display(example);

    const required = new Set(strings(value.required));
    let properties = this.properties(value.properties, required, stack, depth);

    if (Array.isArray(value.allOf)) {
      const merged = new Map(properties.map((p) => [p.name, p]));
      for (const part of value.allOf) {
        const sub = this.schema(part, stack, depth + 1);
        if (!node.description && sub.description) node.description = sub.description;
        for (const p of sub.properties ?? []) merged.set(p.name, p);
        if (node.type === 'any' || node.type === 'allOf') node.type = sub.type === 'any' ? 'object' : sub.type;
      }
      properties = [...merged.values()].map((p) => (required.has(p.name) ? { ...p, required: true } : p));
      if (node.type === 'any') node.type = 'object';
    }
    for (const kind of ['oneOf', 'anyOf'] as const) {
      const variants = value[kind];
      if (Array.isArray(variants) && variants.length > 0) {
        node.composed = { kind, nodes: variants.map((v) => this.schema(v, stack, depth + 1)) };
        if (node.type === 'any') node.type = kind;
        break;
      }
    }

    if (properties.length > 0) node.properties = properties;
    if (value.items !== undefined) node.items = this.schema(Array.isArray(value.items) ? value.items[0] : value.items, stack, depth + 1);
    if (isObj(value.additionalProperties)) node.additional = this.schema(value.additionalProperties, stack, depth + 1);
    else if (value.additionalProperties === true) node.additional = { type: 'any', constraints: [] };
    return node;
  }

  private properties(value: unknown, required: Set<string>, stack: string[], depth: number): SchemaProperty[] {
    if (!isObj(value)) return [];
    return Object.entries(value)
      .slice(0, MAX_PROPERTIES)
      .map(([name, sub]) => ({ name, required: required.has(name), node: this.schema(sub, stack, depth + 1) }));
  }

  private referenced(sibling: Obj, ref: string, stack: string[], depth: number): SchemaNode {
    const name = refName(ref);
    if (!ref.startsWith('#')) {
      this.warn(`External reference "${ref}" is not followed. This viewer works offline, so only references within the document are resolved.`);
      return { type: name, refName: name, constraints: [], unresolved: true };
    }
    if (stack.includes(ref)) return { type: name, refName: name, constraints: [], circular: true };
    const target = resolvePointer(this.root, ref);
    if (target === undefined) {
      this.warn(`The reference "${ref}" does not point to anything in this document.`);
      return { type: name, refName: name, constraints: [], unresolved: true };
    }
    // No depth increment here: the target's own properties/items add one level each, so a
    // reference does not count twice and real specs can nest as deep as they genuinely are.
    const node = this.schema(target, [...stack, ref], depth);
    node.refName = name;
    // OpenAPI 3.1 allows a description next to a $ref; it describes this use of the schema.
    const description = str(sibling.description);
    if (description) node.description = description;
    return node;
  }
}

function typeName(schema: Obj): string {
  const type = schema.type;
  if (typeof type === 'string') return type;
  if (Array.isArray(type)) return strings(type).join(' | ') || 'any';
  if (isObj(schema.properties) || Array.isArray(schema.allOf)) return 'object';
  if (schema.items !== undefined) return 'array';
  if (Array.isArray(schema.oneOf)) return 'oneOf';
  if (Array.isArray(schema.anyOf)) return 'anyOf';
  if (Array.isArray(schema.enum)) return 'enum';
  return 'any';
}

function display(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    const text = JSON.stringify(value);
    return text.length > 200 ? `${text.slice(0, 200)}…` : text;
  } catch {
    return String(value);
  }
}

function constraintsOf(schema: Obj): string[] {
  const out: string[] = [];
  const num = (key: string, label: string) => {
    if (typeof schema[key] === 'number') out.push(`${label} ${schema[key]}`);
  };
  num('minLength', 'min length');
  num('maxLength', 'max length');
  num('minimum', 'min');
  num('maximum', 'max');
  num('exclusiveMinimum', 'exclusive min');
  num('exclusiveMaximum', 'exclusive max');
  num('multipleOf', 'multiple of');
  num('minItems', 'min items');
  num('maxItems', 'max items');
  if (schema.uniqueItems === true) out.push('unique items');
  if (typeof schema.pattern === 'string') out.push(`pattern ${schema.pattern}`);
  return out;
}

// ------------------------------------------------------------------- the document

function mediaList(converter: Converter, content: unknown): ApiMedia[] {
  if (!isObj(content)) return [];
  return Object.entries(content).map(([mediaType, media]) => {
    const m = isObj(media) ? media : {};
    const result: ApiMedia = { mediaType };
    if (m.schema !== undefined) result.schema = converter.schema(m.schema);
    const example = m.example !== undefined ? m.example : isObj(m.examples) ? Object.values(m.examples).map((e) => (isObj(e) ? e.value : undefined)).find((v) => v !== undefined) : undefined;
    if (example !== undefined) result.example = display(example);
    return result;
  });
}

/** Fields a Swagger 2.0 non-body parameter carries inline, which in 3.x live under `schema`. */
function swaggerParamSchema(p: Obj): Obj {
  const picked: Obj = {};
  for (const key of ['type', 'format', 'items', 'enum', 'default', 'minimum', 'maximum', 'minLength', 'maxLength', 'pattern', 'minItems', 'maxItems', 'uniqueItems', 'multipleOf', 'collectionFormat']) {
    if (p[key] !== undefined) picked[key] = p[key];
  }
  return picked;
}

function describeContact(info: Obj): string | undefined {
  const contact = isObj(info.contact) ? info.contact : null;
  if (!contact) return undefined;
  return [str(contact.name), str(contact.email), str(contact.url)].filter(Boolean).join(' · ') || undefined;
}

function buildSecurity(raw: Obj, v2: boolean): ApiSecurityScheme[] {
  const source = v2 ? raw.securityDefinitions : isObj(raw.components) ? raw.components.securitySchemes : undefined;
  if (!isObj(source)) return [];
  return Object.entries(source).map(([name, def]) => {
    const d = isObj(def) ? def : {};
    const type = str(d.type) ?? 'unknown';
    let detail: string | undefined;
    if (type === 'http') detail = [str(d.scheme), str(d.bearerFormat)].filter(Boolean).join(' · ') || undefined;
    else if (type === 'apiKey') detail = `${str(d.name) ?? ''} in ${str(d.in) ?? 'header'}`.trim();
    else if (type === 'oauth2') {
      const flows = isObj(d.flows) ? Object.keys(d.flows) : [str(d.flow)].filter((f): f is string => !!f);
      detail = flows.join(', ') || undefined;
    } else if (type === 'basic') detail = 'HTTP basic';
    return detail ? { name, type, detail } : { name, type };
  });
}

function buildServers(raw: Obj, v2: boolean): ApiServer[] {
  if (v2) {
    const host = str(raw.host);
    const basePath = str(raw.basePath) ?? '';
    if (!host) return basePath ? [{ url: basePath }] : [];
    const schemes = strings(raw.schemes);
    return (schemes.length > 0 ? schemes : ['https']).map((scheme) => ({ url: `${scheme}://${host}${basePath}` }));
  }
  return list(raw.servers)
    .filter(isObj)
    .map((s) => ({ url: str(s.url) ?? '/', ...(str(s.description) ? { description: str(s.description) as string } : {}) }));
}

export function buildApiSpec(raw: unknown): ToolResult<ApiSpec> {
  if (!isObj(raw)) return err('This is not an OpenAPI document: it should be an object with an "openapi" or "swagger" field.');

  const v2 = str(raw.swagger) !== undefined;
  const v3 = str(raw.openapi) !== undefined;
  if (!v2 && !v3) {
    return err('This does not look like an OpenAPI or Swagger document: it has no top-level "openapi" (3.x) or "swagger" (2.0) field.');
  }
  if (v3 && !String(raw.openapi).startsWith('3.')) {
    return err(`OpenAPI version "${String(raw.openapi)}" is not supported. This viewer reads OpenAPI 3.x and Swagger 2.0.`);
  }
  if (v2 && !String(raw.swagger).startsWith('2')) {
    return err(`Swagger version "${String(raw.swagger)}" is not supported. This viewer reads OpenAPI 3.x and Swagger 2.0.`);
  }

  const converter = new Converter(raw);
  const warnings = converter.warnings;
  const info = isObj(raw.info) ? raw.info : {};
  if (!isObj(raw.info)) warnings.add('The document has no "info" section, so it has no title or version.');

  const rootConsumes = strings(raw.consumes);
  const rootProduces = strings(raw.produces);
  const rootSecurity = Array.isArray(raw.security) ? raw.security : undefined;

  const securityNames = (value: unknown): string[] => {
    if (!Array.isArray(value)) return [];
    if (value.length === 0) return ['none'];
    const names = new Set<string>();
    for (const requirement of value) {
      if (isObj(requirement)) {
        const keys = Object.keys(requirement);
        if (keys.length === 0) names.add('none');
        for (const key of keys) names.add(key);
      }
    }
    return [...names];
  };

  const operations: ApiOperation[] = [];
  const seenOperationIds = new Map<string, string>();
  const paths = isObj(raw.paths) ? raw.paths : {};
  if (!isObj(raw.paths)) warnings.add('The document has no "paths", so there are no endpoints to show.');

  for (const [path, rawItem] of Object.entries(paths)) {
    if (path.startsWith('x-')) continue;
    const item = converter.deref(rawItem);
    if (!isObj(item)) continue;
    if (!path.startsWith('/')) warnings.add(`The path "${path}" does not start with "/".`);

    const pathParameters = list(item.parameters);
    for (const method of HTTP_METHODS) {
      const op = item[method];
      if (!isObj(op)) continue;

      const merged = new Map<string, unknown>();
      for (const p of [...pathParameters, ...list(op.parameters)]) {
        const resolved = converter.deref(p);
        if (isObj(resolved)) merged.set(`${str(resolved.in) ?? ''}:${str(resolved.name) ?? ''}`, resolved);
      }

      const parameters: ApiParameter[] = [];
      let requestBody: ApiRequestBody | undefined;
      for (const p of merged.values() as Iterable<Obj>) {
        const where = str(p.in) ?? 'query';
        if (v2 && where === 'body') {
          const consumes = strings(op.consumes).length > 0 ? strings(op.consumes) : rootConsumes.length > 0 ? rootConsumes : ['application/json'];
          const schema = converter.schema(p.schema);
          requestBody = {
            ...(str(p.description) ? { description: str(p.description) as string } : {}),
            required: p.required === true,
            content: consumes.map((mediaType) => ({ mediaType, schema })),
          };
          continue;
        }
        const schemaSource = v2 ? swaggerParamSchema(p) : p.schema;
        const param: ApiParameter = {
          name: str(p.name) ?? '(unnamed)',
          in: where,
          required: p.required === true || where === 'path',
          deprecated: p.deprecated === true,
          schema: schemaSource !== undefined ? converter.schema(schemaSource) : undefined,
        };
        const description = str(p.description);
        if (description) param.description = description;
        if (!param.schema && isObj(p.content)) {
          const first = mediaList(converter, p.content)[0];
          if (first?.schema) param.schema = first.schema;
        }
        parameters.push(param);
      }

      if (!v2) {
        const body = converter.deref(op.requestBody);
        if (isObj(body)) {
          requestBody = {
            ...(str(body.description) ? { description: str(body.description) as string } : {}),
            required: body.required === true,
            content: mediaList(converter, body.content),
          };
        }
      }

      const produces = strings(op.produces).length > 0 ? strings(op.produces) : rootProduces.length > 0 ? rootProduces : ['application/json'];
      const responses: ApiResponse[] = [];
      if (isObj(op.responses)) {
        for (const [status, rawResponse] of Object.entries(op.responses)) {
          if (status.startsWith('x-')) continue;
          const r = converter.deref(rawResponse);
          if (!isObj(r)) {
            responses.push({ status, headers: [], content: [] });
            continue;
          }
          let content = v2 ? [] : mediaList(converter, r.content);
          if (v2 && r.schema !== undefined) {
            const schema = converter.schema(r.schema);
            content = produces.map((mediaType) => ({ mediaType, schema }));
          }
          const response: ApiResponse = { status, headers: isObj(r.headers) ? Object.keys(r.headers) : [], content };
          const description = str(r.description);
          if (description) response.description = description;
          responses.push(response);
        }
      }
      if (responses.length === 0) warnings.add(`${method.toUpperCase()} ${path} declares no responses.`);

      const operationId = str(op.operationId);
      const id = `${method.toUpperCase()} ${path}`;
      if (operationId) {
        const earlier = seenOperationIds.get(operationId);
        if (earlier) warnings.add(`The operationId "${operationId}" is used by both ${earlier} and ${id}. It should be unique.`);
        else seenOperationIds.set(operationId, id);
      }

      const operation: ApiOperation = {
        id,
        method: method.toUpperCase() as Uppercase<HttpMethod>,
        path,
        tags: strings(op.tags),
        deprecated: op.deprecated === true,
        parameters,
        responses,
        security: securityNames(op.security !== undefined ? op.security : rootSecurity),
      };
      if (operationId) operation.operationId = operationId;
      const summary = str(op.summary);
      if (summary) operation.summary = summary;
      const description = str(op.description);
      if (description) operation.description = description;
      if (requestBody) operation.requestBody = requestBody;
      operations.push(operation);
    }
  }

  const tagMap = new Map<string, ApiTag>();
  for (const t of list(raw.tags).filter(isObj)) {
    const name = str(t.name);
    if (name) tagMap.set(name, str(t.description) ? { name, description: str(t.description) as string } : { name });
  }
  for (const op of operations) for (const t of op.tags) if (!tagMap.has(t)) tagMap.set(t, { name: t });

  const schemaSource = v2 ? raw.definitions : isObj(raw.components) ? raw.components.schemas : undefined;
  const schemaPrefix = v2 ? '#/definitions/' : '#/components/schemas/';
  const schemas = isObj(schemaSource)
    ? Object.entries(schemaSource).map(([name, schema]) => ({
        name,
        node: { ...converter.schema(schema, [`${schemaPrefix}${name}`]), refName: name },
      }))
    : [];

  const spec: ApiSpec = {
    format: v2 ? 'Swagger 2.0' : `OpenAPI ${String(raw.openapi)}`,
    title: str(info.title) ?? 'Untitled API',
    version: str(info.version) ?? '',
    servers: buildServers(raw, v2),
    tags: [...tagMap.values()],
    operations,
    schemas,
    securitySchemes: buildSecurity(raw, v2),
    warnings: [...warnings],
  };
  const description = str(info.description);
  if (description) spec.description = description;
  const terms = str(info.termsOfService);
  if (terms) spec.termsOfService = terms;
  const contact = describeContact(info);
  if (contact) spec.contact = contact;
  const license = isObj(info.license) ? str(info.license.name) : undefined;
  if (license) spec.license = license;
  return ok(spec);
}

/** Parses and normalises in one step. */
export async function readApiSpec(text: string): Promise<ToolResult<{ spec: ApiSpec; json: string }>> {
  const parsed = await parseSpecText(text);
  if (!parsed.ok) return parsed;
  const built = buildApiSpec(parsed.value);
  if (!built.ok) return built;
  return ok({ spec: built.value, json: JSON.stringify(parsed.value, null, 2) });
}

// -------------------------------------------------------------------- helpers

/** Operations grouped by their first tag, in the order tags are declared; untagged ones go under "default". */
export function groupByTag(spec: ApiSpec): { tag: ApiTag; operations: ApiOperation[] }[] {
  const groups = new Map<string, ApiOperation[]>();
  for (const tag of spec.tags) groups.set(tag.name, []);
  for (const op of spec.operations) {
    const key = op.tags[0] ?? 'default';
    if (!groups.has(key)) groups.set(key, []);
    (groups.get(key) as ApiOperation[]).push(op);
  }
  const described = new Map(spec.tags.map((t) => [t.name, t]));
  return [...groups.entries()]
    .filter(([, ops]) => ops.length > 0)
    .map(([name, operations]) => ({ tag: described.get(name) ?? { name }, operations }));
}

/** Case-insensitive match on path, method, summary, description, operationId and tags. */
export function matchesOperation(op: ApiOperation, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  return [op.path, op.method, op.summary, op.description, op.operationId, ...op.tags].some((field) => field?.toLowerCase().includes(needle));
}

/** A Markdown list of the endpoints, for pasting into docs or an issue. */
export function endpointsMarkdown(spec: ApiSpec): string {
  const lines = [`# ${spec.title}${spec.version ? ` (${spec.version})` : ''}`, ''];
  for (const { tag, operations } of groupByTag(spec)) {
    lines.push(`## ${tag.name}`, '');
    for (const op of operations) {
      lines.push(`- \`${op.method} ${op.path}\`${op.summary ? ` — ${op.summary}` : ''}${op.deprecated ? ' (deprecated)' : ''}`);
    }
    lines.push('');
  }
  return lines.join('\n').trimEnd();
}

const PRIMITIVES: ReadonlySet<string> = new Set(['string', 'integer', 'number', 'boolean']);

/** A one-line type label for a schema node, e.g. "array of Pet" or "string (date-time)". */
export function schemaLabel(node: SchemaNode): string {
  let label: string;
  if (node.type === 'array' && node.items) label = `array of ${schemaLabel(node.items)}`;
  else if (node.refName && node.type !== node.refName && PRIMITIVES.has(node.type)) label = `${node.refName} (${node.type})`;
  else label = node.refName ?? node.type;
  if (node.format) label += ` (${node.format})`;
  return label;
}
