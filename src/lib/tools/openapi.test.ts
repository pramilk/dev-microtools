import { describe, it, expect } from 'vitest';
import {
  readApiSpec,
  parseSpecText,
  buildApiSpec,
  groupByTag,
  matchesOperation,
  endpointsMarkdown,
  schemaLabel,
  MAX_INPUT_LENGTH,
  type ApiSpec,
} from './openapi';

const PETSTORE_YAML = `openapi: 3.0.3
info:
  title: Petstore
  version: 1.2.0
  description: A tiny pet store.
  license:
    name: MIT
servers:
  - url: https://api.example.com/v1
    description: Production
tags:
  - name: pets
    description: Everything about pets
paths:
  /pets:
    parameters:
      - name: X-Trace
        in: header
        schema:
          type: string
    get:
      tags: [pets]
      operationId: listPets
      summary: List pets
      parameters:
        - name: limit
          in: query
          description: How many to return
          schema:
            type: integer
            format: int32
            maximum: 100
      responses:
        '200':
          description: A list of pets
          headers:
            X-Next:
              schema:
                type: string
          content:
            application/json:
              schema:
                type: array
                items:
                  $ref: '#/components/schemas/Pet'
        default:
          $ref: '#/components/responses/Error'
    post:
      tags: [pets]
      operationId: createPet
      summary: Create a pet
      security:
        - apiKey: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/NewPet'
      responses:
        '201':
          description: Created
  /pets/{id}:
    delete:
      deprecated: true
      summary: Delete a pet
      parameters:
        - $ref: '#/components/parameters/PetId'
      responses:
        '204':
          description: Gone
components:
  parameters:
    PetId:
      name: id
      in: path
      description: The pet id
      schema:
        type: string
  responses:
    Error:
      description: Unexpected error
      content:
        application/json:
          schema:
            type: object
            properties:
              message:
                type: string
  securitySchemes:
    apiKey:
      type: apiKey
      name: X-API-Key
      in: header
  schemas:
    NewPet:
      type: object
      required: [name]
      properties:
        name:
          type: string
          minLength: 1
          example: Rex
        tag:
          type: string
          nullable: true
    Pet:
      allOf:
        - $ref: '#/components/schemas/NewPet'
        - type: object
          required: [id]
          properties:
            id:
              type: integer
              format: int64
              readOnly: true
            status:
              type: string
              enum: [available, sold]
              default: available
`;

const SWAGGER_JSON = JSON.stringify({
  swagger: '2.0',
  info: { title: 'Legacy', version: '0.1' },
  host: 'api.legacy.test',
  basePath: '/v2',
  schemes: ['https', 'http'],
  consumes: ['application/json'],
  produces: ['application/json'],
  paths: {
    '/users/{id}': {
      get: {
        tags: ['users'],
        summary: 'Get a user',
        parameters: [{ name: 'id', in: 'path', required: true, type: 'integer', format: 'int64' }],
        responses: { '200': { description: 'ok', schema: { $ref: '#/definitions/User' } } },
      },
      put: {
        summary: 'Update',
        parameters: [{ name: 'body', in: 'body', required: true, schema: { $ref: '#/definitions/User' } }],
        responses: { '200': { description: 'ok' } },
      },
    },
  },
  definitions: {
    User: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' } } },
  },
  securityDefinitions: { basic: { type: 'basic' } },
});

const read = async (text: string): Promise<ApiSpec> => {
  const result = await readApiSpec(text);
  if (!result.ok) throw new Error(result.error);
  return result.value.spec;
};

const build = (value: unknown): ApiSpec => {
  const result = buildApiSpec(value);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe('OpenAPI 3 (YAML)', () => {
  it('reads the document header', async () => {
    const spec = await read(PETSTORE_YAML);
    expect(spec).toMatchObject({
      format: 'OpenAPI 3.0.3',
      title: 'Petstore',
      version: '1.2.0',
      description: 'A tiny pet store.',
      license: 'MIT',
      servers: [{ url: 'https://api.example.com/v1', description: 'Production' }],
      tags: [{ name: 'pets', description: 'Everything about pets' }],
    });
    expect(spec.warnings).toEqual([]);
  });

  it('lists operations in path order with their metadata', async () => {
    const spec = await read(PETSTORE_YAML);
    expect(spec.operations.map((o) => o.id)).toEqual(['GET /pets', 'POST /pets', 'DELETE /pets/{id}']);
    const del = spec.operations[2]!;
    expect(del.deprecated).toBe(true);
    expect(del.security).toEqual([]);
  });

  it('merges path-level and operation-level parameters, and resolves parameter $refs', async () => {
    const spec = await read(PETSTORE_YAML);
    expect(spec.operations[0]!.parameters.map((p) => `${p.in}:${p.name}`)).toEqual(['header:X-Trace', 'query:limit']);
    const limit = spec.operations[0]!.parameters[1]!;
    expect(limit.description).toBe('How many to return');
    expect(limit.schema).toMatchObject({ type: 'integer', format: 'int32', constraints: ['max 100'] });

    const id = spec.operations[2]!.parameters[0]!;
    expect(id).toMatchObject({ name: 'id', in: 'path', required: true, description: 'The pet id' });
  });

  it('resolves response $refs, headers and array item schemas', async () => {
    const spec = await read(PETSTORE_YAML);
    const [ok200, fallback] = spec.operations[0]!.responses;
    expect(ok200!.headers).toEqual(['X-Next']);
    expect(schemaLabel(ok200!.content[0]!.schema!)).toBe('array of Pet');
    expect(fallback).toMatchObject({ status: 'default', description: 'Unexpected error' });
    expect(fallback!.content[0]!.schema!.properties![0]!.name).toBe('message');
  });

  it('reads the request body and operation security', async () => {
    const spec = await read(PETSTORE_YAML);
    const post = spec.operations[1]!;
    expect(post.requestBody).toMatchObject({ required: true });
    expect(post.requestBody!.content[0]).toMatchObject({ mediaType: 'application/json' });
    expect(post.requestBody!.content[0]!.schema!.refName).toBe('NewPet');
    expect(post.security).toEqual(['apiKey']);
    expect(spec.securitySchemes).toEqual([{ name: 'apiKey', type: 'apiKey', detail: 'X-API-Key in header' }]);
  });

  it('merges allOf into one object and keeps required, enum, default and readOnly', async () => {
    const spec = await read(PETSTORE_YAML);
    const pet = spec.schemas.find((s) => s.name === 'Pet')!.node;
    expect(pet.type).toBe('object');
    const byName = Object.fromEntries(pet.properties!.map((p) => [p.name, p]));
    expect(Object.keys(byName)).toEqual(['name', 'tag', 'id', 'status']);
    expect(byName.name).toMatchObject({ required: true });
    expect(byName.name!.node).toMatchObject({ example: 'Rex', constraints: ['min length 1'] });
    expect(byName.tag!.node.nullable).toBe(true);
    expect(byName.id).toMatchObject({ required: true });
    expect(byName.id!.node).toMatchObject({ readOnly: true, format: 'int64' });
    expect(byName.status!.node).toMatchObject({ enum: ['available', 'sold'], default: 'available' });
  });

  it('groups operations by tag, with untagged ones under "default"', async () => {
    const spec = await read(PETSTORE_YAML);
    const groups = groupByTag(spec);
    expect(groups.map((g) => [g.tag.name, g.operations.length])).toEqual([
      ['pets', 2],
      ['default', 1],
    ]);
  });
});

describe('Swagger 2.0 (JSON)', () => {
  it('reads servers from host, basePath and schemes', async () => {
    const spec = await read(SWAGGER_JSON);
    expect(spec.format).toBe('Swagger 2.0');
    expect(spec.servers.map((s) => s.url)).toEqual(['https://api.legacy.test/v2', 'http://api.legacy.test/v2']);
  });

  it('turns inline parameters, body parameters and response schemas into the shared model', async () => {
    const spec = await read(SWAGGER_JSON);
    const [get, put] = spec.operations;
    expect(get!.parameters[0]).toMatchObject({ name: 'id', in: 'path', required: true });
    expect(get!.parameters[0]!.schema).toMatchObject({ type: 'integer', format: 'int64' });
    expect(get!.responses[0]!.content[0]).toMatchObject({ mediaType: 'application/json' });
    expect(get!.responses[0]!.content[0]!.schema!.refName).toBe('User');

    expect(put!.parameters).toEqual([]);
    expect(put!.requestBody).toMatchObject({ required: true });
    expect(put!.requestBody!.content[0]!.schema!.properties!.map((p) => p.name)).toEqual(['id', 'name']);
  });

  it('reads definitions and security definitions', async () => {
    const spec = await read(SWAGGER_JSON);
    expect(spec.schemas.map((s) => s.name)).toEqual(['User']);
    expect(spec.securitySchemes).toEqual([{ name: 'basic', type: 'basic', detail: 'HTTP basic' }]);
  });
});

describe('references', () => {
  const doc = (schemas: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    openapi: '3.1.0',
    info: { title: 't', version: '1' },
    paths: {},
    components: { schemas },
    ...extra,
  });

  it('shows a self-referencing schema by name instead of expanding it forever', () => {
    const spec = build(doc({ Node: { type: 'object', properties: { child: { $ref: '#/components/schemas/Node' }, value: { type: 'string' } } } }));
    const node = spec.schemas[0]!.node;
    expect(node.properties![0]!.node).toMatchObject({ refName: 'Node', circular: true });
    expect(node.properties![1]!.node.type).toBe('string');
  });

  it('handles mutual recursion', () => {
    const spec = build(
      doc({
        A: { type: 'object', properties: { b: { $ref: '#/components/schemas/B' } } },
        B: { type: 'object', properties: { a: { $ref: '#/components/schemas/A' } } },
      })
    );
    const a = spec.schemas[0]!.node;
    expect(a.properties![0]!.node.properties![0]!.node.circular).toBe(true);
  });

  it('reports a reference that points at nothing, and keeps going', () => {
    const spec = build(doc({ A: { type: 'object', properties: { x: { $ref: '#/components/schemas/Missing' } } } }));
    expect(spec.schemas[0]!.node.properties![0]!.node).toMatchObject({ unresolved: true, refName: 'Missing' });
    expect(spec.warnings.join(' ')).toMatch(/does not point to anything/);
  });

  it('does not fetch external references, and says so', () => {
    const spec = build(doc({ A: { $ref: 'https://example.com/schemas/a.json#/A' } }));
    expect(spec.schemas[0]!.node.unresolved).toBe(true);
    expect(spec.warnings.join(' ')).toMatch(/External reference.*offline/);
  });

  it('decodes JSON pointer escapes and percent-encoding', () => {
    const spec = build(
      doc({ 'a/b': { type: 'string' }, 'My Schema': { type: 'integer' }, U: { type: 'object', properties: { p: { $ref: '#/components/schemas/a~1b' }, q: { $ref: '#/components/schemas/My%20Schema' } } } })
    );
    const u = spec.schemas.find((s) => s.name === 'U')!.node;
    expect(u.properties!.map((p) => p.node.type)).toEqual(['string', 'integer']);
  });

  it('stays bounded on a reference blow-up instead of freezing', () => {
    // Each level references the previous one twice: 2^30 nodes if expanded naively.
    const schemas: Record<string, unknown> = { S0: { type: 'string' } };
    for (let i = 1; i <= 30; i += 1) {
      schemas[`S${i}`] = { type: 'object', properties: { a: { $ref: `#/components/schemas/S${i - 1}` }, b: { $ref: `#/components/schemas/S${i - 1}` } } };
    }
    const started = Date.now();
    const spec = build(doc(schemas));
    expect(Date.now() - started).toBeLessThan(5000);
    expect(spec.warnings.join(' ')).toMatch(/very large|in part/);
  });

  it('renders oneOf, anyOf, additionalProperties and 3.1 type arrays', () => {
    const spec = build(
      doc({
        Pet: { oneOf: [{ $ref: '#/components/schemas/Cat' }, { type: 'string' }] },
        Cat: { type: 'object' },
        Map: { type: 'object', additionalProperties: { type: 'integer' } },
        Maybe: { type: ['string', 'null'] },
      })
    );
    const [pet, , map, maybe] = spec.schemas.map((s) => s.node);
    expect(pet!.composed).toMatchObject({ kind: 'oneOf' });
    expect(pet!.composed!.nodes.map((n) => schemaLabel(n))).toEqual(['Cat', 'string']);
    expect(map!.additional!.type).toBe('integer');
    expect(maybe!.type).toBe('string | null');
  });
});

describe('problems and bad input', () => {
  it('warns about duplicate operationIds, missing responses and odd paths', () => {
    const spec = build({
      openapi: '3.0.0',
      info: { title: 't', version: '1' },
      paths: {
        '/a': { get: { operationId: 'x', responses: { '200': { description: 'ok' } } } },
        '/b': { get: { operationId: 'x' } },
        'c': { post: { responses: { '200': { description: 'ok' } } } },
      },
    });
    const text = spec.warnings.join(' | ');
    expect(text).toMatch(/operationId "x" is used by both GET \/a and GET \/b/);
    expect(text).toMatch(/GET \/b declares no responses/);
    expect(text).toMatch(/"c" does not start with "\/"/);
  });

  it('treats an explicit empty security list as "none"', () => {
    const spec = build({
      openapi: '3.0.0',
      info: { title: 't', version: '1' },
      security: [{ key: [] }],
      paths: { '/a': { get: { security: [], responses: { '200': { description: 'ok' } } }, post: { responses: { '200': { description: 'ok' } } } } },
    });
    expect(spec.operations.map((o) => o.security)).toEqual([['none'], ['key']]);
  });

  it('rejects documents that are not OpenAPI', async () => {
    for (const text of ['{"hello":"world"}', 'name: just yaml\nvalue: 1']) {
      const result = await readApiSpec(text);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/no top-level "openapi"/);
    }
  });

  it('rejects unsupported versions with a clear message', () => {
    expect(buildApiSpec({ openapi: '2.5', info: {} }).ok).toBe(false);
    const result = buildApiSpec({ swagger: '1.2', info: {} });
    expect(!result.ok && result.error).toMatch(/not supported/);
  });

  it('reports invalid JSON and invalid YAML', async () => {
    const json = await parseSpecText('{"openapi": ');
    expect(!json.ok && json.error).toMatch(/not valid JSON/);
    const yaml = await parseSpecText('a: [1, 2\nb: : :');
    expect(!yaml.ok && yaml.error).toMatch(/not valid YAML or JSON/);
  });

  it('rejects empty, scalar and oversized input', async () => {
    expect((await parseSpecText('  ')).ok).toBe(false);
    expect((await parseSpecText('just a string')).ok).toBe(false);
    expect((await parseSpecText('x'.repeat(MAX_INPUT_LENGTH + 1))).ok).toBe(false);
  });

  it('keeps YAML dates as strings rather than Date objects', async () => {
    const result = await parseSpecText('openapi: 3.0.0\ninfo:\n  title: t\n  version: 2024-01-15\npaths: {}');
    const spec = result.ok ? build(result.value) : null;
    expect(spec?.version).toBe('2024-01-15');
  });

  it('copes with a spec that has no paths or info', () => {
    const spec = build({ openapi: '3.0.0' });
    expect(spec.title).toBe('Untitled API');
    expect(spec.operations).toEqual([]);
    expect(spec.warnings.join(' ')).toMatch(/no "paths"/);
  });

  it('reads unicode titles and descriptions', async () => {
    const spec = await read('openapi: 3.0.0\ninfo:\n  title: 日本語 API 🌍\n  version: "1"\npaths: {}');
    expect(spec.title).toBe('日本語 API 🌍');
  });
});

describe('helpers', () => {
  it('filters operations by path, method, summary and tag', async () => {
    const spec = await read(PETSTORE_YAML);
    const matches = (q: string) => spec.operations.filter((o) => matchesOperation(o, q)).map((o) => o.id);
    expect(matches('')).toHaveLength(3);
    expect(matches('delete')).toEqual(['DELETE /pets/{id}']);
    expect(matches('create')).toEqual(['POST /pets']);
    expect(matches('PETS')).toHaveLength(3);
    expect(matches('zzz')).toEqual([]);
  });

  it('builds a Markdown endpoint list', async () => {
    const spec = await read(PETSTORE_YAML);
    expect(endpointsMarkdown(spec)).toBe(
      ['# Petstore (1.2.0)', '', '## pets', '', '- `GET /pets` — List pets', '- `POST /pets` — Create a pet', '', '## default', '', '- `DELETE /pets/{id}` — Delete a pet (deprecated)'].join('\n')
    );
  });

  it('labels types readably', () => {
    expect(schemaLabel({ type: 'string', format: 'date-time', constraints: [] })).toBe('string (date-time)');
    expect(schemaLabel({ type: 'string', refName: 'Status', constraints: [] })).toBe('Status (string)');
    expect(schemaLabel({ type: 'array', items: { type: 'integer', constraints: [] }, constraints: [] })).toBe('array of integer');
    expect(schemaLabel({ type: 'object', refName: 'Pet', constraints: [] })).toBe('Pet');
  });
});

describe('nesting depth', () => {
  it('expands a realistic chain of references without cutting it short', () => {
    // Order → Customer → Address → Country → Region → Zone: five $ref hops, which a double-counted depth limit would truncate.
    const spec = build({
      openapi: '3.0.0',
      info: { title: 't', version: '1' },
      paths: {},
      components: {
        schemas: {
          Order: { type: 'object', properties: { customer: { $ref: '#/components/schemas/Customer' } } },
          Customer: { type: 'object', properties: { address: { $ref: '#/components/schemas/Address' } } },
          Address: { type: 'object', properties: { country: { $ref: '#/components/schemas/Country' } } },
          Country: { type: 'object', properties: { region: { $ref: '#/components/schemas/Region' } } },
          Region: { type: 'object', properties: { zone: { $ref: '#/components/schemas/Zone' } } },
          Zone: { type: 'object', properties: { code: { type: 'string' } } },
        },
      },
    });
    let node = spec.schemas[0]!.node;
    for (const name of ['customer', 'address', 'country', 'region', 'zone']) node = node.properties![0]!.node;
    expect(node.properties![0]!.name).toBe('code');
    expect(spec.warnings).toEqual([]);
  });
});
