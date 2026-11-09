import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  readApiSpec,
  groupByTag,
  matchesOperation,
  endpointsMarkdown,
  schemaLabel,
  type ApiMedia,
  type ApiOperation,
  type ApiSpec,
  type SchemaNode,
  type SchemaProperty,
} from '../lib/tools/openapi';
import { readShareStateFromLocation } from '../lib/shareLink';
import { ErrorMessage } from './shared/ErrorMessage';
import { CopyButton } from './shared/CopyButton';
import { DownloadButton } from './shared/DownloadButton';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { FindingList } from './shared/FindingList';
import { useTextFileDrop } from './shared/useTextFileDrop';

/** Same value as the worked example in openapi-viewer.mdx, so the page and the button never drift apart. */
const EXAMPLE_SPEC = `openapi: 3.0.3
info:
  title: Pet Store
  version: 1.0.0
  description: A small example API.
servers:
  - url: https://api.example.com/v1
paths:
  /pets:
    get:
      tags: [pets]
      summary: List pets
      parameters:
        - name: limit
          in: query
          description: Maximum number of pets to return
          schema:
            type: integer
            maximum: 100
      responses:
        '200':
          description: A list of pets
          content:
            application/json:
              schema:
                type: array
                items:
                  $ref: '#/components/schemas/Pet'
    post:
      tags: [pets]
      summary: Create a pet
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/Pet'
      responses:
        '201':
          description: Created
components:
  schemas:
    Pet:
      type: object
      required: [id, name]
      properties:
        id:
          type: integer
          format: int64
        name:
          type: string
        status:
          type: string
          enum: [available, sold]`;

interface ShareState {
  text: string;
}

const METHOD_CLASS: Record<string, string> = {
  GET: 'get',
  POST: 'post',
  PUT: 'put',
  PATCH: 'put',
  DELETE: 'delete',
};

const statusClass = (status: string): string => {
  const first = status[0];
  if (first === '2') return 'ok';
  if (first === '3') return 'redirect';
  if (first === '4') return 'client';
  if (first === '5') return 'server';
  return 'other';
};

// ----------------------------------------------------------------- schema tree

function SchemaMeta({ node }: { node: SchemaNode }) {
  return (
    <>
      {node.nullable && <span class="oa-badge">nullable</span>}
      {node.readOnly && <span class="oa-badge">read-only</span>}
      {node.writeOnly && <span class="oa-badge">write-only</span>}
      {node.deprecated && <span class="oa-badge oa-badge--warn">deprecated</span>}
      {node.circular && <span class="oa-badge">recursive</span>}
      {node.unresolved && <span class="oa-badge oa-badge--warn">unresolved reference</span>}
      {node.truncated && <span class="oa-badge">shown in part</span>}
    </>
  );
}

function SchemaDetails({ node }: { node: SchemaNode }) {
  return (
    <>
      {node.description && <p class="oa-desc">{node.description}</p>}
      {node.enum && node.enum.length > 0 && (
        <p class="oa-meta">
          Allowed values: {node.enum.map((v) => (
            <code key={v}>{v}</code>
          ))}
        </p>
      )}
      {node.default !== undefined && (
        <p class="oa-meta">
          Default: <code>{node.default}</code>
        </p>
      )}
      {node.example !== undefined && (
        <p class="oa-meta">
          Example: <code>{node.example}</code>
        </p>
      )}
      {node.constraints.length > 0 && <p class="oa-meta">{node.constraints.join(' · ')}</p>}
    </>
  );
}

/** The properties of a node, looking through arrays to the object they hold. */
function childProperties(node: SchemaNode): SchemaProperty[] {
  if (node.properties) return node.properties;
  if (node.items) return childProperties(node.items);
  return [];
}

function SchemaChildren({ node, depth }: { node: SchemaNode; depth: number }) {
  const properties = childProperties(node);
  const additional = node.additional ?? node.items?.additional;
  const composed = node.composed ?? node.items?.composed;
  if (properties.length === 0 && !additional && !composed) return null;

  const body = (
    <>
      {properties.length > 0 && (
        <ul class="oa-props">
          {properties.map((p) => (
            <PropertyRow key={p.name} property={p} depth={depth + 1} />
          ))}
        </ul>
      )}
      {additional && (
        <p class="oa-meta">
          Additional properties: <span class="oa-type">{schemaLabel(additional)}</span>
        </p>
      )}
      {composed && (
        <div class="oa-composed">
          <p class="oa-meta">{composed.kind === 'oneOf' ? 'One of' : 'Any of'}:</p>
          {composed.nodes.map((variant, index) => (
            <div key={index} class="oa-variant">
              <span class="oa-type">{schemaLabel(variant)}</span> <SchemaMeta node={variant} />
              <SchemaDetails node={variant} />
              {!variant.circular && <SchemaChildren node={variant} depth={depth + 1} />}
            </div>
          ))}
        </div>
      )}
    </>
  );

  if (node.circular) return null;
  if (depth < 2) return body;
  const count = properties.length;
  return (
    <details class="oa-nested">
      <summary>{count > 0 ? `${count} propert${count === 1 ? 'y' : 'ies'}` : 'Details'}</summary>
      {body}
    </details>
  );
}

function PropertyRow({ property, depth }: { property: SchemaProperty; depth: number }) {
  const { name, required, node } = property;
  return (
    <li class="oa-prop">
      <div class="oa-prop__head">
        <code class="oa-prop__name">{name}</code>
        {required && <span class="oa-req">required</span>}
        <span class="oa-type">{schemaLabel(node)}</span>
        <SchemaMeta node={node} />
      </div>
      <SchemaDetails node={node} />
      <SchemaChildren node={node} depth={depth} />
    </li>
  );
}

function SchemaView({ node }: { node: SchemaNode }) {
  return (
    <div class="oa-schema">
      <div class="oa-prop__head">
        <span class="oa-type">{schemaLabel(node)}</span>
        <SchemaMeta node={node} />
      </div>
      <SchemaDetails node={node} />
      <SchemaChildren node={node} depth={0} />
    </div>
  );
}

function MediaView({ media }: { media: ApiMedia[] }) {
  if (media.length === 0) return null;
  return (
    <>
      {media.map((m) => (
        <div key={m.mediaType} class="oa-media">
          <p class="oa-meta">
            <code>{m.mediaType}</code>
          </p>
          {m.schema && <SchemaView node={m.schema} />}
          {m.example !== undefined && (
            <details class="oa-nested">
              <summary>Example</summary>
              <pre class="oa-example">{m.example}</pre>
            </details>
          )}
        </div>
      ))}
    </>
  );
}

// ------------------------------------------------------------------ operations

function OperationView({ op, open }: { op: ApiOperation; open: boolean }) {
  const parameters = op.parameters;
  return (
    <details class={`oa-op oa-op--${METHOD_CLASS[op.method] ?? 'other'}`} open={open}>
      <summary class="oa-op__summary">
        <span class={`oa-method oa-method--${METHOD_CLASS[op.method] ?? 'other'}`}>{op.method}</span>
        <code class={`oa-op__path${op.deprecated ? ' oa-op__path--deprecated' : ''}`}>{op.path}</code>
        {op.summary && <span class="oa-op__text">{op.summary}</span>}
        {op.deprecated && <span class="oa-badge oa-badge--warn">deprecated</span>}
      </summary>

      <div class="oa-op__body">
        {op.description && <p class="oa-desc">{op.description}</p>}
        <p class="oa-meta">
          {op.operationId && (
            <>
              operationId <code>{op.operationId}</code>
              {' · '}
            </>
          )}
          {op.security.length > 0 ? (
            <>
              Security: {op.security.map((s) => (
                <code key={s}>{s}</code>
              ))}
            </>
          ) : (
            'Security: not specified'
          )}
        </p>

        {parameters.length > 0 && (
          <section>
            <h4 class="oa-h">Parameters</h4>
            <div class="oa-table-wrap">
              <table class="oa-table">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">In</th>
                    <th scope="col">Type</th>
                    <th scope="col">Description</th>
                  </tr>
                </thead>
                <tbody>
                  {parameters.map((p) => (
                    <tr key={`${p.in}:${p.name}`}>
                      <th scope="row">
                        <code>{p.name}</code>
                        {p.required && <span class="oa-req">required</span>}
                        {p.deprecated && <span class="oa-badge oa-badge--warn">deprecated</span>}
                      </th>
                      <td>{p.in}</td>
                      <td>
                        {p.schema ? <span class="oa-type">{schemaLabel(p.schema)}</span> : '—'}
                        {p.schema && p.schema.enum && <p class="oa-meta">{p.schema.enum.join(' | ')}</p>}
                        {p.schema && p.schema.constraints.length > 0 && <p class="oa-meta">{p.schema.constraints.join(' · ')}</p>}
                      </td>
                      <td>{p.description ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {op.requestBody && (
          <section>
            <h4 class="oa-h">
              Request body {op.requestBody.required && <span class="oa-req">required</span>}
            </h4>
            {op.requestBody.description && <p class="oa-desc">{op.requestBody.description}</p>}
            <MediaView media={op.requestBody.content} />
          </section>
        )}

        <section>
          <h4 class="oa-h">Responses</h4>
          {op.responses.length === 0 && <p class="oa-meta">No responses are declared.</p>}
          {op.responses.map((r) => (
            <div key={r.status} class="oa-response">
              <p class="oa-response__head">
                <span class={`oa-status oa-status--${statusClass(r.status)}`}>{r.status}</span>
                <span>{r.description ?? ''}</span>
              </p>
              {r.headers.length > 0 && (
                <p class="oa-meta">
                  Headers: {r.headers.map((h) => (
                    <code key={h}>{h}</code>
                  ))}
                </p>
              )}
              <MediaView media={r.content} />
            </div>
          ))}
        </section>
      </div>
    </details>
  );
}

// ------------------------------------------------------------------------ main

export default function OpenApiViewer() {
  const [text, setText] = useState('');
  const [spec, setSpec] = useState<ApiSpec | null>(null);
  const [json, setJson] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [expandAll, setExpandAll] = useState(false);
  const [expandVersion, setExpandVersion] = useState(0);
  const requestId = useRef(0);

  const { isDragActive, dropHandlers } = useTextFileDrop(setText);

  useEffect(() => {
    void readShareStateFromLocation<ShareState>().then((restored) => {
      if (!restored?.ok || typeof restored.value.text !== 'string') return;
      setText(restored.value.text);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  useEffect(() => {
    const id = (requestId.current += 1);

    if (text.trim() === '') {
      setSpec(null);
      setJson('');
      setError(null);
      return;
    }

    // Debounced: parsing a large YAML document on every keystroke would make typing lag.
    const timer = setTimeout(() => {
      void readApiSpec(text).then((result) => {
        if (id !== requestId.current) return;
        if (result.ok) {
          setSpec(result.value.spec);
          setJson(result.value.json);
          setError(null);
        } else {
          setSpec(null);
          setJson('');
          setError(result.error);
        }
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [text]);

  const groups = useMemo(() => {
    if (!spec) return [];
    return groupByTag(spec)
      .map((g) => ({ ...g, operations: g.operations.filter((op) => matchesOperation(op, query)) }))
      .filter((g) => g.operations.length > 0);
  }, [spec, query]);

  const shown = groups.reduce((sum, g) => sum + g.operations.length, 0);
  const markdown = useMemo(() => (spec ? endpointsMarkdown(spec) : ''), [spec]);
  const searching = query.trim() !== '';

  return (
    <div class="tool">
      <div class="tool-bar">
        <span class="field__hint">Paste an OpenAPI 3.x or Swagger 2.0 document, JSON or YAML</span>
        <span class="tool-bar__spacer" />
        <ShareLinkButton getState={() => ({ text })} describe="this API document" />
        <button type="button" class="btn" onClick={() => setText(EXAMPLE_SPEC)} title="Load a small example">
          Load example
        </button>
        <button type="button" class="btn" onClick={() => { setText(''); setQuery(''); }} disabled={text === ''} title="Clear the document">
          Clear
        </button>
      </div>

      <div class="field">
        <label class="field__label" for="oa-input">
          <span>OpenAPI / Swagger document</span>
        </label>
        <textarea
          id="oa-input"
          class={`textarea${isDragActive ? ' textarea--drag-active' : ''}`}
          style="min-height:12rem"
          spellcheck={false}
          autocomplete="off"
          placeholder="Paste a spec here, or drop a .json / .yaml file"
          value={text}
          aria-invalid={error !== null}
          onInput={(event) => setText((event.target as HTMLTextAreaElement).value)}
          {...dropHandlers}
        />
      </div>

      <ErrorMessage message={error} />

      {spec && (
        <>
          <section class="result-card" aria-label="API overview">
            <div class="tool-bar">
              <h3 class="oa-title">
                {spec.title} {spec.version && <span class="oa-version">v{spec.version}</span>}
                <span class="oa-badge">{spec.format}</span>
              </h3>
              <span class="tool-bar__spacer" />
              <CopyButton value={markdown} label="Copy endpoints" describe="the endpoint list as Markdown" />
              <DownloadButton value={json} filename="openapi.json" mimeType="application/json" label="Download JSON" describe="the document as JSON" />
            </div>
            {spec.description && <p class="oa-desc">{spec.description}</p>}
            <p class="oa-meta">
              {spec.operations.length} endpoint{spec.operations.length === 1 ? '' : 's'} · {spec.schemas.length} schema{spec.schemas.length === 1 ? '' : 's'}
              {spec.license && ` · ${spec.license} license`}
              {spec.contact && ` · ${spec.contact}`}
            </p>
            {spec.servers.length > 0 && (
              <p class="oa-meta">
                Servers: {spec.servers.map((s) => (
                  <code key={s.url} title={s.description}>{s.url}</code>
                ))}
              </p>
            )}
            {spec.securitySchemes.length > 0 && (
              <p class="oa-meta">
                Security: {spec.securitySchemes.map((s) => (
                  <code key={s.name} title={s.detail}>{`${s.name} (${s.type})`}</code>
                ))}
              </p>
            )}
          </section>

          {spec.warnings.length > 0 && (
            <FindingList
              items={spec.warnings.map((warning, index) => ({
                id: `w${index}`,
                severity: 'warning' as const,
                title: warning,
                detail: 'Reported while reading the document. The rest of it is still shown.',
              }))}
            />
          )}

          <div class="tool-bar" role="group" aria-label="Endpoint controls">
            <input
              type="search"
              class="input"
              style="max-width:18rem"
              placeholder="Search endpoints…"
              aria-label="Search endpoints"
              value={query}
              onInput={(event) => setQuery((event.target as HTMLInputElement).value)}
            />
            <span class="field__hint tnum" role="status" aria-live="polite">
              {searching ? `${shown} of ${spec.operations.length} endpoints` : `${spec.operations.length} endpoints`}
            </span>
            <span class="tool-bar__spacer" />
            <button
              type="button"
              class="btn"
              onClick={() => {
                setExpandAll(!expandAll);
                setExpandVersion((v) => v + 1);
              }}
            >
              {expandAll ? 'Collapse all' : 'Expand all'}
            </button>
          </div>

          {groups.length === 0 && (
            <p class="field__hint">{spec.operations.length === 0 ? 'This document declares no endpoints.' : 'No endpoints match your search.'}</p>
          )}

          {groups.map(({ tag, operations }) => (
            <section key={`${tag.name}-${expandVersion}`} class="oa-group" aria-label={`${tag.name} endpoints`}>
              <h3 class="oa-group__title">
                {tag.name} <span class="oa-version">{operations.length}</span>
              </h3>
              {tag.description && <p class="oa-desc">{tag.description}</p>}
              {operations.map((op) => (
                <OperationView key={op.id} op={op} open={expandAll} />
              ))}
            </section>
          ))}

          {spec.schemas.length > 0 && (
            <section class="oa-group" aria-label="Schemas">
              <h3 class="oa-group__title">
                Schemas <span class="oa-version">{spec.schemas.length}</span>
              </h3>
              {spec.schemas
                .filter((s) => !searching || s.name.toLowerCase().includes(query.trim().toLowerCase()))
                .map((s) => (
                  <details key={`${s.name}-${expandVersion}`} class="oa-op oa-op--schema" open={expandAll}>
                    <summary class="oa-op__summary">
                      <code class="oa-op__path">{s.name}</code>
                      <span class="oa-op__text">{schemaLabel({ ...s.node, refName: undefined })}</span>
                    </summary>
                    <div class="oa-op__body">
                      <SchemaView node={{ ...s.node, refName: undefined }} />
                    </div>
                  </details>
                ))}
            </section>
          )}
        </>
      )}

      <style>{`
        .oa-title { margin: 0; font-size: var(--text-lg); display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
        .oa-version { font-size: var(--text-sm); font-weight: 400; color: var(--text-subtle); font-family: var(--font-mono); }
        .oa-desc { margin: var(--space-1) 0; color: var(--text-muted); font-size: var(--text-sm); white-space: pre-wrap; overflow-wrap: anywhere; }
        .oa-meta { margin: var(--space-1) 0; color: var(--text-muted); font-size: var(--text-sm); display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: baseline; }
        .oa-meta code, .oa-desc code { font-family: var(--font-mono); font-size: var(--text-xs); background: var(--surface-2); border-radius: var(--radius-sm, 4px); padding: 0 var(--space-1); color: var(--text); }
        .oa-group { display: flex; flex-direction: column; gap: var(--space-2); }
        .oa-group__title { margin: var(--space-3) 0 var(--space-1); font-size: var(--text-base); }
        .oa-op { border: 1px solid var(--border); border-left-width: 4px; border-radius: var(--radius); background: var(--surface); }
        .oa-op--get { border-left-color: var(--accent); }
        .oa-op--post { border-left-color: var(--success); }
        .oa-op--put { border-left-color: var(--warning); }
        .oa-op--delete { border-left-color: var(--danger); }
        .oa-op--other, .oa-op--schema { border-left-color: var(--border-strong); }
        .oa-op__summary { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); padding: var(--space-2) var(--space-3); cursor: pointer; list-style: none; }
        .oa-op__summary::-webkit-details-marker { display: none; }
        .oa-op__summary:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
        .oa-op__path { font-family: var(--font-mono); font-size: var(--text-sm); overflow-wrap: anywhere; }
        .oa-op__path--deprecated { text-decoration: line-through; color: var(--text-subtle); }
        .oa-op__text { color: var(--text-muted); font-size: var(--text-sm); }
        .oa-op__body { padding: var(--space-3) var(--space-4) var(--space-4); border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: var(--space-3); }
        .oa-h { margin: 0 0 var(--space-2); font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.08em; color: var(--text-subtle); font-family: var(--font-mono); }
        .oa-method, .oa-status, .oa-badge, .oa-req { display: inline-block; font-family: var(--font-mono); font-size: var(--text-xs); font-weight: 600; padding: 0 var(--space-2); border-radius: var(--radius-sm, 4px); border: 1px solid var(--border); background: var(--surface-2); color: var(--text-muted); line-height: 1.6; }
        .oa-method { min-width: 4.2rem; text-align: center; }
        .oa-method--get { color: var(--accent); background: var(--accent-subtle); border-color: var(--accent-border); }
        .oa-method--post, .oa-status--ok { color: var(--success); background: var(--success-subtle); border-color: var(--success-border); }
        .oa-method--put, .oa-status--client, .oa-badge--warn { color: var(--warning); background: var(--warning-subtle); border-color: var(--warning-border); }
        .oa-method--delete, .oa-status--server { color: var(--danger); background: var(--danger-subtle); border-color: var(--danger-border); }
        .oa-status--redirect { color: var(--accent); background: var(--accent-subtle); border-color: var(--accent-border); }
        .oa-badge { font-weight: 400; margin-inline-start: var(--space-1); }
        .oa-req { color: var(--danger); background: transparent; border-color: var(--danger-border); font-weight: 400; margin-inline-start: var(--space-2); }
        .oa-type { font-family: var(--font-mono); font-size: var(--text-sm); color: var(--accent); }
        .oa-response { border-top: 1px dashed var(--border); padding-top: var(--space-2); }
        .oa-response__head { display: flex; gap: var(--space-3); align-items: center; margin: 0 0 var(--space-1); font-size: var(--text-sm); }
        .oa-table-wrap { overflow-x: auto; }
        .oa-table { border-collapse: collapse; width: 100%; font-size: var(--text-sm); }
        .oa-table th, .oa-table td { text-align: left; vertical-align: top; padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--border); }
        .oa-table thead th { font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-subtle); }
        .oa-table tbody th { font-weight: 400; white-space: nowrap; }
        .oa-schema, .oa-media { display: flex; flex-direction: column; gap: var(--space-1); }
        .oa-media { padding: var(--space-2) 0; }
        .oa-props { list-style: none; margin: var(--space-2) 0 0; padding: 0 0 0 var(--space-3); border-left: 2px solid var(--border); display: flex; flex-direction: column; gap: var(--space-2); }
        .oa-prop__head { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2); }
        .oa-prop__name { font-family: var(--font-mono); font-size: var(--text-sm); font-weight: 600; }
        .oa-nested > summary { cursor: pointer; color: var(--text-muted); font-size: var(--text-sm); }
        .oa-nested > summary:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
        .oa-variant { padding: var(--space-2) var(--space-3); border-left: 2px solid var(--accent-border); margin: var(--space-1) 0; }
        .oa-example { margin: var(--space-1) 0 0; padding: var(--space-3); background: var(--surface-2); border-radius: var(--radius); font-family: var(--font-mono); font-size: var(--text-xs); overflow-x: auto; }
      `}</style>
    </div>
  );
}
