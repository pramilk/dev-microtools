import { type ToolResult, ok, err } from './result';

/**
 * SQL DDL → entity-relationship diagram. Pure logic: a tolerant, dialect-agnostic reader for
 * `CREATE TABLE` / `ALTER TABLE ... FOREIGN KEY` statements that produces a schema model, and
 * an emitter that turns the model into Mermaid `erDiagram` source (rendered by the existing
 * Mermaid renderer, so this tool adds no renderer of its own).
 *
 * It is a reader, not a validator: anything it does not recognise (INSERTs, indexes, views,
 * vendor options) is skipped rather than rejected, so a real `pg_dump --schema-only` or
 * `mysqldump --no-data` file can be pasted as-is.
 */

export interface SqlColumn {
  name: string;
  /** Normalised base type, e.g. `varchar(255)`, `timestamp_with_time_zone`, `decimal`. */
  type: string;
  primaryKey: boolean;
  notNull: boolean;
  unique: boolean;
}

export interface SqlForeignKey {
  columns: string[];
  refTable: string;
  refColumns: string[];
}

export interface SqlTable {
  name: string;
  columns: SqlColumn[];
  foreignKeys: SqlForeignKey[];
  /** Column sets (lower-cased names) that are unique — each is one UNIQUE constraint. */
  uniqueSets: string[][];
}

export interface SqlSchema {
  tables: SqlTable[];
}

export const MAX_INPUT_LENGTH = 200_000;

export const SQL_ER_EXAMPLE = `CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  name VARCHAR(100),
  created_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE posts (
  id SERIAL PRIMARY KEY,
  author_id INTEGER NOT NULL REFERENCES users(id),
  title VARCHAR(200) NOT NULL,
  body TEXT,
  published_at TIMESTAMP
);

CREATE TABLE comments (
  id SERIAL PRIMARY KEY,
  post_id INTEGER NOT NULL,
  user_id INTEGER,
  body TEXT NOT NULL,
  FOREIGN KEY (post_id) REFERENCES posts (id),
  FOREIGN KEY (user_id) REFERENCES users (id)
);

CREATE TABLE tags (
  id SERIAL PRIMARY KEY,
  label VARCHAR(50) NOT NULL UNIQUE
);

CREATE TABLE post_tags (
  post_id INTEGER NOT NULL REFERENCES posts(id),
  tag_id INTEGER NOT NULL REFERENCES tags(id),
  PRIMARY KEY (post_id, tag_id)
);`;

// ---------------------------------------------------------------------------------------------
// Scanning helpers
// ---------------------------------------------------------------------------------------------

const IDENT = String.raw`(?:"[^"]+"|` + '`[^`]+`' + String.raw`|\[[^\]]+\]|[\w$]+)`;
const QUALIFIED = `(?:${IDENT}\\s*\\.\\s*)*${IDENT}`;

/** Strips surrounding identifier quotes (`"x"`, `` `x` ``, `[x]`). */
function unquote(identifier: string): string {
  const trimmed = identifier.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === '`' && last === '`') || (first === '[' && last === ']')) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

/** `schema.table` / `[dbo].[Users]` → the final segment, unquoted. */
function tableNameOf(qualified: string): string {
  const parts = qualified.match(new RegExp(IDENT, 'g')) ?? [qualified];
  return unquote(parts[parts.length - 1] ?? qualified);
}

function identList(text: string): string[] {
  return (text.match(new RegExp(IDENT, 'g')) ?? []).map(unquote).filter((name) => !/^(asc|desc)$/i.test(name));
}

/** Removes `--` line comments and slash-star block comments, leaving string/identifier
 *  literals untouched. A single pass so a `--` inside a string is not mistaken for a comment. */
export function stripSqlComments(sql: string): string {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];
    if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === ch) {
          if (sql[j + 1] === ch) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      out += sql.slice(i, j + 1);
      i = j + 1;
    } else if (ch === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
    } else if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      out += ' ';
      i = end === -1 ? sql.length : end + 2;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

/** Splits on `sep` at paren depth 0, ignoring separators inside quotes. */
function splitTopLevel(text: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === sep && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part !== '');
}

/** Index of the `)` matching the `(` at `openIndex`, or -1. */
function matchingParen(text: string, openIndex: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Replaces string literals and parenthesised groups with blanks, so keyword tests on a column
 *  definition cannot be fooled by `DEFAULT 'not null'` or a CHECK expression. */
function maskLiterals(text: string): string {
  let out = '';
  let depth = 0;
  let quote: string | null = null;
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = null;
      out += ' ';
      continue;
    }
    if (ch === "'") {
      quote = ch;
      out += ' ';
    } else if (ch === '(') {
      depth += 1;
      out += depth === 1 ? '(' : ' ';
    } else if (ch === ')') {
      out += depth === 1 ? ')' : ' ';
      depth = Math.max(0, depth - 1);
    } else {
      out += depth > 0 ? ' ' : ch;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------------------------

const TYPE_STOP = /^(not|null|primary|unique|references|default|check|constraint|generated|auto_increment|autoincrement|identity|collate|comment|on|as)$/i;

/** Reads a column's type from the text after its name, stopping at the first constraint keyword. */
function readType(rest: string): { type: string; remainder: string } {
  const words: string[] = [];
  let cursor = 0;
  const wordRe = /\s*([\w$]+(?:\s*\.\s*[\w$]+)?|"[^"]+")(\s*\([^)]*\))?(\s*(?:\[\s*\])+)?/y;
  for (;;) {
    wordRe.lastIndex = cursor;
    const match = wordRe.exec(rest);
    if (!match) break;
    const word = match[1]!;
    if (TYPE_STOP.test(word)) break;
    const params = match[2]?.replace(/\s+/g, '') ?? '';
    const keepParams = /^\(\d+\)$/.test(params) ? params : '';
    const array = match[3] ? '[]' : '';
    words.push(`${unquote(word)}${keepParams}${array}`);
    cursor = wordRe.lastIndex;
    // `double precision`, `character varying`, `timestamp with time zone`, `int unsigned` continue the type.
    const following = /^\s*(precision|varying|with|without|unsigned|zerofill|signed)\b/i.exec(rest.slice(cursor));
    if (!following && !/^\s*(time|zone)\b/i.test(rest.slice(cursor))) break;
  }
  const type = words.join('_').toLowerCase() || 'unknown';
  return { type, remainder: rest.slice(cursor) };
}

function parseReferences(text: string): { table: string; columns: string[] } | null {
  const match = new RegExp(String.raw`\breferences\s+(${QUALIFIED})\s*(?:\(([^)]*)\))?`, 'i').exec(text);
  if (!match) return null;
  return { table: tableNameOf(match[1]!), columns: match[2] ? identList(match[2]) : [] };
}

const TABLE_CONSTRAINT = new RegExp(
  String.raw`^(?:constraint\s+(?:${IDENT})\s+)?(primary\s+key|foreign\s+key|unique(?:\s+(?:key|index))?|check|exclude)\b`,
  'i'
);
const NON_COLUMN = /^(key|index|fulltext|spatial|period|like)\b/i;

function parseColumnLine(line: string): SqlColumn & { references: { table: string; columns: string[] } | null } {
  const nameMatch = new RegExp(`^(${IDENT})\\s*`).exec(line);
  const name = unquote(nameMatch?.[1] ?? line.split(/\s+/)[0] ?? '');
  const afterName = line.slice(nameMatch?.[0].length ?? name.length);
  const { type, remainder } = readType(afterName);
  const masked = maskLiterals(remainder);
  return {
    name,
    type,
    primaryKey: /\bprimary\s+key\b/i.test(masked),
    notNull: /\bnot\s+null\b/i.test(masked),
    unique: /\bunique\b/i.test(masked),
    references: parseReferences(remainder),
  };
}

/** Adds a column-level or table-level constraint clause to `table`. Returns true if recognised. */
function applyTableConstraint(table: SqlTable, clause: string): boolean {
  const kind = TABLE_CONSTRAINT.exec(clause)?.[1]?.toLowerCase().replace(/\s+/g, ' ');
  if (!kind) return false;

  const columnsMatch = /\(([^)]*)\)/.exec(clause);
  const columns = columnsMatch ? identList(columnsMatch[1]!) : [];

  if (kind === 'primary key') {
    for (const column of table.columns) {
      if (columns.some((name) => name.toLowerCase() === column.name.toLowerCase())) {
        column.primaryKey = true;
        column.notNull = true;
      }
    }
    if (columns.length > 1) table.uniqueSets.push(columns.map((c) => c.toLowerCase()));
  } else if (kind === 'foreign key') {
    const references = parseReferences(clause);
    if (references && columns.length > 0) {
      table.foreignKeys.push({ columns, refTable: references.table, refColumns: references.columns });
    }
  } else if (kind.startsWith('unique')) {
    if (columns.length > 0) table.uniqueSets.push(columns.map((c) => c.toLowerCase()));
  }
  return true;
}

function parseCreateTable(statement: string): SqlTable | null {
  const head = new RegExp(
    String.raw`^create\s+(?:or\s+replace\s+)?(?:(?:global\s+|local\s+)?(?:temporary|temp)\s+|unlogged\s+|virtual\s+)?table\s+(?:if\s+not\s+exists\s+)?(${QUALIFIED})\s*\(`,
    'i'
  ).exec(statement);
  if (!head) return null;

  const open = head[0].length - 1;
  const close = matchingParen(statement, open);
  const body = statement.slice(open + 1, close === -1 ? statement.length : close);

  const table: SqlTable = { name: tableNameOf(head[1]!), columns: [], foreignKeys: [], uniqueSets: [] };
  const constraintLines: string[] = [];

  for (const item of splitTopLevel(body, ',')) {
    if (TABLE_CONSTRAINT.test(item) || NON_COLUMN.test(item)) {
      constraintLines.push(item);
      continue;
    }
    const column = parseColumnLine(item);
    if (column.name === '') continue;
    const { references, ...plain } = column;
    table.columns.push(plain);
    if (references) {
      table.foreignKeys.push({
        columns: [column.name],
        refTable: references.table,
        refColumns: references.columns,
      });
    }
    if (column.unique) table.uniqueSets.push([column.name.toLowerCase()]);
  }

  // Applied after all columns exist, because table-level PRIMARY KEY (a, b) names columns
  // that may be declared earlier or later in the list.
  for (const line of constraintLines) applyTableConstraint(table, line);
  return table;
}

function parseAlterTable(statement: string, tables: Map<string, SqlTable>): void {
  const head = new RegExp(
    String.raw`^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${QUALIFIED})\s+(.*)$`,
    'is'
  ).exec(statement);
  if (!head) return;
  const table = tables.get(tableNameOf(head[1]!).toLowerCase());
  if (!table) return;

  for (const clause of splitTopLevel(head[2]!, ',')) {
    const add = /^add\s+(.*)$/is.exec(clause);
    if (add) applyTableConstraint(table, add[1]!.trim());
  }
}

/** Splits a script into statements on top-level `;`. */
function splitStatements(sql: string): string[] {
  return splitTopLevel(sql, ';');
}

export function parseSqlSchema(input: string): ToolResult<SqlSchema> {
  if (input.trim() === '') return err('Paste CREATE TABLE statements to draw, or load the example.');
  if (input.length > MAX_INPUT_LENGTH) {
    return err(
      `Input is too large (${input.length.toLocaleString()} characters, limit ${MAX_INPUT_LENGTH.toLocaleString()}). Paste only the schema (CREATE TABLE statements), not a data dump.`
    );
  }

  const tables = new Map<string, SqlTable>();
  const statements = splitStatements(stripSqlComments(input));

  for (const statement of statements) {
    if (/^create\s/i.test(statement)) {
      const table = parseCreateTable(statement);
      if (table) tables.set(table.name.toLowerCase(), table);
    }
  }
  // ALTER TABLE statements are handled in a second pass so they work whatever order a dump
  // lists them in (most dumps put every foreign key after all the tables).
  for (const statement of statements) {
    if (/^alter\s+table\s/i.test(statement)) parseAlterTable(statement, tables);
  }

  if (tables.size === 0) {
    return err(
      'No CREATE TABLE statements found. Paste your schema DDL, for example: CREATE TABLE users (id INT PRIMARY KEY, name TEXT);'
    );
  }
  return ok({ tables: [...tables.values()] });
}

// ---------------------------------------------------------------------------------------------
// Mermaid emission
// ---------------------------------------------------------------------------------------------

export type ColumnDetail = 'all' | 'keys' | 'none';

export interface SqlToErOptions {
  /** Which columns appear inside each entity box. */
  columns: ColumnDetail;
}

export const DEFAULT_OPTIONS: SqlToErOptions = { columns: 'all' };

export const COLUMN_DETAILS: readonly { id: ColumnDetail; label: string }[] = [
  { id: 'all', label: 'All columns' },
  { id: 'keys', label: 'Key columns only' },
  { id: 'none', label: 'Table names only' },
];

export const isColumnDetail = (value: unknown): value is ColumnDetail =>
  COLUMN_DETAILS.some((detail) => detail.id === value);

/** Mermaid identifiers allow letters, digits and underscores; anything else becomes `_`. */
export function mermaidIdentifier(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_]/g, '_');
  return /^[A-Za-z_]/.test(cleaned) ? cleaned : `_${cleaned}`;
}

function mermaidType(type: string): string {
  return type.replace(/[^A-Za-z0-9_()[\]-]/g, '_');
}

export interface ErDiagramResult {
  mermaid: string;
  tableCount: number;
  relationshipCount: number;
  /** Non-fatal observations, e.g. a foreign key pointing at a table that was not pasted. */
  warnings: string[];
}

const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && a.every((name) => b.includes(name));

export function buildErDiagram(schema: SqlSchema, options: SqlToErOptions = DEFAULT_OPTIONS): ErDiagramResult {
  const warnings: string[] = [];
  const known = new Set(schema.tables.map((table) => table.name.toLowerCase()));
  const lines: string[] = ['erDiagram'];
  const relationships: string[] = [];

  for (const table of schema.tables) {
    const fkColumns = new Set(table.foreignKeys.flatMap((fk) => fk.columns.map((c) => c.toLowerCase())));
    const entity = mermaidIdentifier(table.name);

    const attributes: string[] = [];
    if (options.columns !== 'none') {
      for (const column of table.columns) {
        const lower = column.name.toLowerCase();
        const isFk = fkColumns.has(lower);
        const isUnique = !column.primaryKey && table.uniqueSets.some((set) => set.length === 1 && set[0] === lower);
        if (options.columns === 'keys' && !column.primaryKey && !isFk && !isUnique) continue;
        const keys = [column.primaryKey ? 'PK' : '', isFk ? 'FK' : '', isUnique ? 'UK' : ''].filter(Boolean);
        attributes.push(
          `        ${mermaidType(column.type)} ${mermaidIdentifier(column.name)}${keys.length > 0 ? ` ${keys.join(', ')}` : ''}`
        );
      }
    }
    lines.push(attributes.length > 0 ? `    ${entity} {\n${attributes.join('\n')}\n    }` : `    ${entity} {\n    }`);

    for (const fk of table.foreignKeys) {
      if (!known.has(fk.refTable.toLowerCase())) {
        warnings.push(
          `"${table.name}" references "${fk.refTable}", which is not in the pasted SQL — it is drawn as an empty box.`
        );
      }
      const lowerCols = fk.columns.map((c) => c.toLowerCase());
      const cols = lowerCols.map((name) => table.columns.find((c) => c.name.toLowerCase() === name));
      const required = cols.length > 0 && cols.every((c) => c?.notNull || c?.primaryKey);
      const pkSet = table.columns.filter((c) => c.primaryKey).map((c) => c.name.toLowerCase());
      const oneToOne =
        sameSet(lowerCols, pkSet) || table.uniqueSets.some((set) => sameSet(lowerCols, set));

      const parentSide = required ? '||' : '|o';
      const childSide = oneToOne ? 'o|' : 'o{';
      relationships.push(
        `    ${mermaidIdentifier(fk.refTable)} ${parentSide}--${childSide} ${entity} : "${fk.columns.join(', ').replace(/"/g, "'")}"`
      );
    }
  }

  lines.push(...relationships);
  return {
    mermaid: lines.join('\n'),
    tableCount: schema.tables.length,
    relationshipCount: relationships.length,
    warnings: [...new Set(warnings)],
  };
}

/** Convenience: SQL text → Mermaid `erDiagram` source. */
export function sqlToErDiagram(sql: string, options: SqlToErOptions = DEFAULT_OPTIONS): ToolResult<ErDiagramResult> {
  const parsed = parseSqlSchema(sql);
  if (!parsed.ok) return parsed;
  return ok(buildErDiagram(parsed.value, options));
}
