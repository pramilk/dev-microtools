import { describe, it, expect } from 'vitest';
import {
  parseSqlSchema,
  buildErDiagram,
  sqlToErDiagram,
  stripSqlComments,
  mermaidIdentifier,
  SQL_ER_EXAMPLE,
  MAX_INPUT_LENGTH,
  type SqlSchema,
} from './sqlToEr';

const schemaOf = (sql: string): SqlSchema => {
  const result = parseSqlSchema(sql);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe('stripSqlComments', () => {
  it('removes line and block comments', () => {
    expect(stripSqlComments('a -- x\nb /* y */ c').replace(/\s+/g, ' ')).toBe('a b c');
  });
  it('keeps comment markers inside string literals', () => {
    expect(stripSqlComments("DEFAULT '-- not a comment'")).toBe("DEFAULT '-- not a comment'");
  });
  it('tolerates an unterminated block comment', () => {
    expect(stripSqlComments('a /* never closed').trim()).toBe('a');
  });
});

describe('parseSqlSchema', () => {
  it('rejects empty and whitespace-only input', () => {
    expect(parseSqlSchema('').ok).toBe(false);
    expect(parseSqlSchema('  \n ').ok).toBe(false);
  });

  it('rejects input with no CREATE TABLE and says what to paste', () => {
    const result = parseSqlSchema('SELECT 1; INSERT INTO t VALUES (1);');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/no create table/i);
  });

  it('rejects oversized input', () => {
    const result = parseSqlSchema('x'.repeat(MAX_INPUT_LENGTH + 1));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/too large/i);
  });

  it('reads columns, types and inline constraints', () => {
    const { tables } = schemaOf(
      'CREATE TABLE users (id SERIAL PRIMARY KEY, email VARCHAR(255) NOT NULL UNIQUE, bio TEXT, price DECIMAL(10,2));'
    );
    expect(tables).toHaveLength(1);
    const [id, email, bio, price] = tables[0]!.columns;
    expect(id).toMatchObject({ name: 'id', type: 'serial', primaryKey: true });
    expect(email).toMatchObject({ type: 'varchar(255)', notNull: true, unique: true });
    expect(bio).toMatchObject({ type: 'text', notNull: false, primaryKey: false });
    expect(price!.type).toBe('decimal');
  });

  it('reads multi-word and array types', () => {
    const { tables } = schemaOf(
      'CREATE TABLE t (a double precision, b timestamp with time zone NOT NULL, c character varying(20), d int[], e INT UNSIGNED);'
    );
    expect(tables[0]!.columns.map((c) => c.type)).toEqual([
      'double_precision',
      'timestamp_with_time_zone',
      'character_varying(20)',
      'int[]',
      'int_unsigned',
    ]);
    expect(tables[0]!.columns[1]!.notNull).toBe(true);
  });

  it('handles IF NOT EXISTS, schema qualifiers and every quoting style', () => {
    const { tables } = schemaOf(
      'CREATE TABLE IF NOT EXISTS [dbo].[Order Items] ([Item Id] INT, `qty` INT, "note" TEXT);'
    );
    expect(tables[0]!.name).toBe('Order Items');
    expect(tables[0]!.columns.map((c) => c.name)).toEqual(['Item Id', 'qty', 'note']);
  });

  it('ignores comments, other statements and trailing table options', () => {
    const { tables } = schemaOf(`
      -- header
      CREATE TABLE a (id INT PRIMARY KEY /* inline */, KEY idx_id (id)) ENGINE=InnoDB DEFAULT CHARSET=utf8;
      INSERT INTO a VALUES (1);
      CREATE INDEX i ON a (id);
    `);
    expect(tables).toHaveLength(1);
    expect(tables[0]!.columns).toHaveLength(1);
  });

  it('is not fooled by keywords inside defaults or checks', () => {
    const { tables } = schemaOf(
      "CREATE TABLE t (a TEXT DEFAULT 'not null primary key', b INT CHECK (b > 0 AND b IS NOT NULL));"
    );
    expect(tables[0]!.columns[0]).toMatchObject({ notNull: false, primaryKey: false });
    expect(tables[0]!.columns[1]).toMatchObject({ notNull: false });
  });

  it('applies composite and named table-level constraints', () => {
    const { tables } = schemaOf(`
      CREATE TABLE b (x INT, y INT, z INT,
        CONSTRAINT pk_b PRIMARY KEY (x, y),
        CONSTRAINT fk_z FOREIGN KEY (z) REFERENCES other (id));
    `);
    const [x, y, z] = tables[0]!.columns;
    expect(x).toMatchObject({ primaryKey: true, notNull: true });
    expect(y).toMatchObject({ primaryKey: true });
    expect(z!.primaryKey).toBe(false);
    expect(tables[0]!.foreignKeys).toEqual([{ columns: ['z'], refTable: 'other', refColumns: ['id'] }]);
  });

  it('applies ALTER TABLE foreign keys regardless of statement order', () => {
    const { tables } = schemaOf(`
      ALTER TABLE ONLY public.posts ADD CONSTRAINT fk FOREIGN KEY (author_id) REFERENCES public.users(id);
      CREATE TABLE users (id INT PRIMARY KEY);
      CREATE TABLE posts (id INT PRIMARY KEY, author_id INT);
    `);
    expect(tables.find((t) => t.name === 'posts')!.foreignKeys).toEqual([
      { columns: ['author_id'], refTable: 'users', refColumns: ['id'] },
    ]);
  });

  it('ignores an ALTER TABLE for a table that was never created', () => {
    const result = parseSqlSchema('CREATE TABLE a (id INT); ALTER TABLE ghost ADD FOREIGN KEY (x) REFERENCES a (id);');
    expect(result.ok).toBe(true);
  });

  it('survives truncated, unbalanced input without throwing', () => {
    expect(parseSqlSchema('CREATE TABLE broken (id INT, name VARCHAR(').ok).toBe(true);
  });

  it('handles Unicode table and column names', () => {
    const { tables } = schemaOf('CREATE TABLE "用户" ("名前" TEXT);');
    expect(tables[0]!.name).toBe('用户');
    expect(tables[0]!.columns[0]!.name).toBe('名前');
  });

  it('copes with a large schema', () => {
    const sql = Array.from(
      { length: 400 },
      (_, i) => `CREATE TABLE t${i} (id INT PRIMARY KEY, p INT REFERENCES t${Math.max(0, i - 1)}(id));`
    ).join('\n');
    expect(schemaOf(sql).tables).toHaveLength(400);
  });
});

describe('buildErDiagram', () => {
  it('draws the example with the right cardinalities', () => {
    const result = sqlToErDiagram(SQL_ER_EXAMPLE);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { mermaid, tableCount, relationshipCount } = result.value;
    expect(mermaid.startsWith('erDiagram')).toBe(true);
    expect(tableCount).toBe(5);
    expect(relationshipCount).toBe(5);
    // NOT NULL foreign key → parent is mandatory; nullable → optional.
    expect(mermaid).toContain('users ||--o{ posts : "author_id"');
    expect(mermaid).toContain('users |o--o{ comments : "user_id"');
    expect(mermaid).toContain('posts ||--o{ comments : "post_id"');
    expect(mermaid).toContain('integer post_id PK, FK');
  });

  it('marks a foreign key that is also unique as one-to-one', () => {
    const schema = schemaOf(`
      CREATE TABLE u (id INT PRIMARY KEY);
      CREATE TABLE profile (user_id INT NOT NULL UNIQUE REFERENCES u(id));
    `);
    expect(buildErDiagram(schema).mermaid).toContain('u ||--o| profile : "user_id"');
  });

  it('warns about a reference to a table that was not pasted', () => {
    const schema = schemaOf('CREATE TABLE a (id INT, b_id INT REFERENCES b(id));');
    expect(buildErDiagram(schema).warnings[0]).toMatch(/"b".*not in the pasted SQL/);
  });

  it('supports self-referencing tables', () => {
    const schema = schemaOf('CREATE TABLE emp (id INT PRIMARY KEY, manager_id INT REFERENCES emp(id));');
    expect(buildErDiagram(schema).mermaid).toContain('emp |o--o{ emp : "manager_id"');
  });

  it('honours the column detail option', () => {
    const schema = schemaOf('CREATE TABLE t (id INT PRIMARY KEY, name TEXT, owner INT REFERENCES o(id));');
    const keys = buildErDiagram(schema, { columns: 'keys' }).mermaid;
    expect(keys).toContain('int id');
    expect(keys).not.toContain('text name');
    const none = buildErDiagram(schema, { columns: 'none' }).mermaid;
    expect(none).not.toContain('int id');
    expect(none).toContain('t {');
  });

  it('sanitises names that Mermaid cannot take', () => {
    expect(mermaidIdentifier('Order Items')).toBe('Order_Items');
    expect(mermaidIdentifier('1st')).toBe('_1st');
    expect(buildErDiagram(schemaOf('CREATE TABLE "my table" ("a-b" TEXT);')).mermaid).toContain('my_table');
  });
});
