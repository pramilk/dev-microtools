import { type ToolResult, ok, err, messageFrom } from './result';

/** Layout engines exposed in the UI. `dot` is hierarchical and what most people want; the
 *  rest are force-directed or radial layouts for undirected / cyclic graphs. */
export const GRAPHVIZ_ENGINES = [
  { id: 'dot', label: 'dot (hierarchical)' },
  { id: 'neato', label: 'neato (spring model)' },
  { id: 'fdp', label: 'fdp (force-directed)' },
  { id: 'sfdp', label: 'sfdp (large graphs)' },
  { id: 'circo', label: 'circo (circular)' },
  { id: 'twopi', label: 'twopi (radial)' },
  { id: 'osage', label: 'osage (clusters)' },
  { id: 'patchwork', label: 'patchwork (treemap)' },
] as const;

export type GraphvizEngine = (typeof GRAPHVIZ_ENGINES)[number]['id'];

export const DEFAULT_ENGINE: GraphvizEngine = 'dot';

export const isGraphvizEngine = (value: unknown): value is GraphvizEngine =>
  GRAPHVIZ_ENGINES.some((engine) => engine.id === value);

export const GRAPHVIZ_DOCS_URL = 'https://graphviz.org/doc/info/lang.html';

/** Same size cap rationale as Mermaid: layout runs on the main thread with no progress. */
export const MAX_INPUT_LENGTH = 50_000;

export interface GraphvizExample {
  id: string;
  label: string;
  code: string;
  engine: GraphvizEngine;
}

export const GRAPHVIZ_EXAMPLES: readonly GraphvizExample[] = [
  {
    id: 'flow',
    label: 'Flowchart',
    engine: 'dot',
    code: `digraph G {
  rankdir=LR;
  node [shape=box, style="rounded,filled", fillcolor="#e0f2fe"];
  Start [shape=circle, fillcolor="#bbf7d0"];
  Check [shape=diamond, fillcolor="#fef9c3"];
  Start -> Check -> Build;
  Check -> Fix [label="fails"];
  Fix -> Check;
  Build -> Deploy;
}`,
  },
  {
    id: 'deps',
    label: 'Dependency graph',
    engine: 'dot',
    code: `digraph deps {
  node [shape=box];
  app -> router;
  app -> store;
  router -> history;
  store -> reducers;
  store -> middleware;
  middleware -> logger;
  reducers -> utils;
  router -> utils;
}`,
  },
  {
    id: 'state',
    label: 'State machine',
    engine: 'dot',
    code: `digraph states {
  rankdir=LR;
  node [shape=circle];
  start [shape=point];
  done [shape=doublecircle];
  start -> idle;
  idle -> loading [label="fetch"];
  loading -> ready [label="ok"];
  loading -> failed [label="error"];
  failed -> loading [label="retry"];
  ready -> done [label="close"];
}`,
  },
  {
    id: 'cluster',
    label: 'Clusters',
    engine: 'dot',
    code: `digraph arch {
  compound=true;
  subgraph cluster_web { label="Web tier"; style=filled; color="#e2e8f0"; web1; web2; }
  subgraph cluster_data { label="Data tier"; style=filled; color="#fde68a"; db; cache; }
  lb -> web1; lb -> web2;
  web1 -> cache; web2 -> cache;
  cache -> db;
}`,
  },
  {
    id: 'network',
    label: 'Undirected network',
    engine: 'neato',
    code: `graph net {
  node [shape=circle, style=filled, fillcolor="#e0f2fe"];
  a -- b -- c -- d -- a;
  a -- c;
  b -- e -- f;
  e -- d;
}`,
  },
  {
    id: 'tree',
    label: 'Binary tree (record nodes)',
    engine: 'dot',
    code: `digraph tree {
  node [shape=record];
  n8 [label="<l>|8|<r>"];
  n3 [label="<l>|3|<r>"];
  n10 [label="<l>|10|<r>"];
  n1 [label="<l>|1|<r>"];
  n6 [label="<l>|6|<r>"];
  n8:l -> n3; n8:r -> n10;
  n3:l -> n1; n3:r -> n6;
}`,
  },
];

export const DEFAULT_EXAMPLE = GRAPHVIZ_EXAMPLES[0]!;

export function exampleById(id: string): GraphvizExample | undefined {
  return GRAPHVIZ_EXAMPLES.find((example) => example.id === id);
}

export function validateDotSource(input: string): ToolResult<string> {
  if (input.trim() === '') {
    return err('Enter Graphviz DOT source to render, or load an example.');
  }
  if (input.length > MAX_INPUT_LENGTH) {
    return err(
      `Input is too large to render in the browser (${input.length.toLocaleString()} characters, limit ${MAX_INPUT_LENGTH.toLocaleString()}).`
    );
  }
  return ok(input);
}

/** The slice of the Viz instance this tool uses — a narrow interface so tests can supply a
 *  fake without loading the WASM build. */
export interface DotRenderer {
  render(
    input: string,
    options: { format: string; engine: string }
  ):
    | { status: 'success'; output: string; errors: { message: string; level?: string }[] }
    | { status: 'failure'; output: undefined; errors: { message: string; level?: string }[] };
}

let vizPromise: Promise<DotRenderer> | null = null;

/** Loaded lazily so the ~700 KB WASM build is only fetched when this tool is opened. A failed
 *  load clears the cache so a retry actually retries. */
function loadViz(): Promise<DotRenderer> {
  if (!vizPromise) {
    vizPromise = import('@viz-js/viz')
      .then((module) => module.instance() as Promise<DotRenderer>)
      .catch((error: unknown) => {
        vizPromise = null;
        throw error;
      });
  }
  return vizPromise;
}

/** Renders DOT to an SVG string with the chosen layout engine. */
export async function renderDot(
  input: string,
  engine: GraphvizEngine,
  renderer?: DotRenderer
): Promise<ToolResult<string>> {
  const validated = validateDotSource(input);
  if (!validated.ok) return validated;

  let viz: DotRenderer;
  try {
    viz = renderer ?? (await loadViz());
  } catch (error) {
    return err(messageFrom(error, 'Could not load the Graphviz renderer — check your connection and try again.'));
  }

  try {
    const result = viz.render(input, { format: 'svg', engine });
    if (result.status === 'failure') {
      const messages = result.errors.map((entry) => entry.message.trim()).filter(Boolean);
      return err(messages.length > 0 ? messages.join('\n') : 'Graphviz could not render this graph — check the DOT syntax.');
    }
    return ok(result.output);
  } catch (error) {
    return err(messageFrom(error, 'Graphviz could not render this graph — check the DOT syntax.'));
  }
}
