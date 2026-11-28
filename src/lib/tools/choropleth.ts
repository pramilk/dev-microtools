import { geoGraticule, geoPath } from 'd3-geo';
import type { GeoProjection } from 'd3-geo';
import type { MultiPolygon } from 'geojson';
import { countryInfo, matchCountry } from './countryCodes';
import type { CountryShape } from './data/worldCountries110m';
import { parseCsv } from './dataFormat';
import { type ProjectionInfo, fitProjection, landMultiPolygon } from './mapProjections';
import { type ToolResult, err, ok } from './result';

/**
 * The Choropleth Map Maker's logic: reading a table of countries and values, joining it to the
 * country outlines, classifying the values (quantiles, equal intervals, natural breaks or a
 * continuous ramp), colouring with ColorBrewer / viridis palettes, and drawing the map and its
 * legend as SVG path data. Pure: strings and numbers out, no DOM.
 */

// ---------------------------------------------------------------------------------------------
// Reading the table
// ---------------------------------------------------------------------------------------------

export interface DataTable {
  headers: string[];
  rows: string[][];
  hasHeader: boolean;
  delimiter: string;
}

/** Tab, semicolon or comma — whichever the first line uses most (tab and semicolon win ties). */
function detectDelimiter(firstLine: string): string {
  const count = (ch: string) => firstLine.split(ch).length - 1;
  if (count('\t') > 0) return '\t';
  if (count(';') > 0 && count(';') >= count(',')) return ';';
  return ',';
}

/** Blank cells and the usual "no data" markers: n/a, NA, null, -, .., ? */
export const isMissingValue = (raw: string): boolean => /^(|n\/?a|null|none|-|—|\.\.|\?)$/i.test(raw.trim());

/**
 * "1,234.5", "12 %", "$3.4", "−7" → numbers; "", "n/a", "-" → null. Thousands separators are
 * only removed where they really are thousands separators, so "1,5" is not read as 15. With
 * `decimalComma` (semicolon-separated tables, as European spreadsheets export) "1.234,5" and
 * "67,8" are read the European way.
 */
export function parseValue(raw: string, decimalComma = false): number | null {
  let text = raw.trim().replace(/[−–]/g, '-').replace(/^[$€£¥]|[%$€£¥]$/g, '').trim();
  if (isMissingValue(text)) return null;
  if (decimalComma) {
    if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(text)) text = text.replace(/\./g, '');
    if (/^-?\d*,\d+$/.test(text)) text = text.replace(',', '.');
  } else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) text = text.replace(/,/g, '');
  text = text.replace(/(\d)[\s  ](?=\d{3}\b)/g, '$1');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

export function parseTable(text: string): ToolResult<DataTable> {
  const trimmed = text.replace(/^﻿/, '').trim();
  if (trimmed === '') return err('Paste a table with a country column and a value column.');
  const delimiter = detectDelimiter(trimmed.split(/\r?\n/, 1)[0] ?? '');
  const parsed = parseCsv(trimmed, delimiter);
  if (!parsed.ok) return err(`The table could not be read: ${parsed.error}`);
  const rows = parsed.value.filter((row) => row.some((cell) => cell.trim() !== ''));
  const width = Math.max(0, ...rows.map((r) => r.length));
  if (width < 2) return err('Each row needs at least two columns: a country and a value, separated by commas or tabs.');
  const first = rows[0] ?? [];
  const isNumeric = (cell: string) => parseValue(cell, delimiter === ';') !== null;
  const hasHeader = rows.length > 1 && !first.some(isNumeric) && (rows[1] ?? []).some(isNumeric);
  const headers = hasHeader ? first.map((h, i) => h.trim() || `Column ${i + 1}`) : Array.from({ length: width }, (_, i) => `Column ${i + 1}`);
  while (headers.length < width) headers.push(`Column ${headers.length + 1}`);
  return ok({ headers, rows: hasHeader ? rows.slice(1) : rows, hasHeader, delimiter });
}

/** The column most of whose cells name a country, and the first mostly-numeric column after it. */
export function guessColumns(table: DataTable): { country: number; value: number } {
  const columns = table.headers.length;
  const share = (col: number, test: (cell: string) => boolean) => {
    const cells = table.rows.map((r) => r[col] ?? '').filter((c) => c.trim() !== '');
    return cells.length === 0 ? 0 : cells.filter(test).length / cells.length;
  };
  let country = 0;
  let best = -1;
  for (let col = 0; col < columns; col += 1) {
    const s = share(col, (cell) => matchCountry(cell) !== undefined && parseValue(cell, table.delimiter === ';') === null);
    if (s > best) {
      best = s;
      country = col;
    }
  }
  let value = -1;
  for (let col = 0; col < columns; col += 1) {
    if (col !== country && share(col, (cell) => parseValue(cell, table.delimiter === ';') !== null) >= 0.5) {
      value = col;
      break;
    }
  }
  if (value < 0) value = country === 0 ? 1 : 0;
  return { country, value };
}

export interface RowProblem {
  /** 1-based row in the data (after any header). */
  row: number;
  text: string;
}

export interface JoinedData {
  /** Country outline id → value. */
  values: Map<string, number>;
  unmatched: RowProblem[];
  /** Rows whose country matched but whose value is not a number. */
  invalid: RowProblem[];
  /** Rows naming a country already seen; the first value is kept. */
  duplicates: RowProblem[];
}

export function joinTable(table: DataTable, countryCol: number, valueCol: number): JoinedData {
  const values = new Map<string, number>();
  const unmatched: RowProblem[] = [];
  const invalid: RowProblem[] = [];
  const duplicates: RowProblem[] = [];
  table.rows.forEach((row, i) => {
    const name = (row[countryCol] ?? '').trim();
    const raw = row[valueCol] ?? '';
    if (name === '') return;
    const id = matchCountry(name);
    if (!id) {
      unmatched.push({ row: i + 1, text: name });
      return;
    }
    const value = parseValue(raw, table.delimiter === ';');
    if (value === null) {
      if (!isMissingValue(raw)) invalid.push({ row: i + 1, text: `${name}: "${raw.trim()}"` });
      return;
    }
    if (values.has(id)) {
      duplicates.push({ row: i + 1, text: name });
      return;
    }
    values.set(id, value);
  });
  return { values, unmatched, invalid, duplicates };
}

// ---------------------------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------------------------

export type ClassMethod = 'quantile' | 'equal' | 'jenks' | 'continuous';

export const CLASS_METHODS: Record<ClassMethod, { label: string; hint: string }> = {
  quantile: { label: 'Quantiles', hint: 'The same number of countries in each class. Good for skewed data such as population or GDP.' },
  jenks: { label: 'Natural breaks', hint: 'Fisher–Jenks: breaks placed where the data has gaps, so similar values share a colour.' },
  equal: { label: 'Equal intervals', hint: 'Classes of equal width. Easy to read, but one outlier can push almost everything into one class.' },
  continuous: { label: 'Continuous', hint: 'A smooth ramp from the lowest value to the highest, without classes.' },
};

export const isClassMethod = (v: unknown): v is ClassMethod => typeof v === 'string' && v in CLASS_METHODS;

/** Quantile of sorted values with linear interpolation (R type 7). */
function quantile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  const h = (sorted.length - 1) * p;
  const lo = Math.floor(h);
  const a = sorted[lo] ?? 0;
  const b = sorted[Math.min(lo + 1, sorted.length - 1)] ?? a;
  return a + (h - lo) * (b - a);
}

/**
 * Fisher–Jenks natural breaks: the k classes that minimise the within-class sum of squared
 * deviations, by dynamic programming (O(k·n²), fine for a few hundred countries).
 */
function jenksBreaks(sorted: readonly number[], k: number): number[] {
  const n = sorted.length;
  const lower: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(k + 1).fill(0));
  const variance: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(k + 1).fill(Infinity));
  for (let j = 1; j <= k; j += 1) {
    const row = lower[1];
    const vrow = variance[1];
    if (row) row[j] = 1;
    if (vrow) vrow[j] = 0;
  }
  for (let l = 2; l <= n; l += 1) {
    let sum = 0;
    let sumSq = 0;
    let w = 0;
    let v = 0;
    for (let m = 1; m <= l; m += 1) {
      const lowerClassLimit = l - m + 1;
      const val = sorted[lowerClassLimit - 1] ?? 0;
      w += 1;
      sum += val;
      sumSq += val * val;
      v = sumSq - (sum * sum) / w;
      const i4 = lowerClassLimit - 1;
      if (i4 !== 0) {
        for (let j = 2; j <= k; j += 1) {
          const candidate = v + (variance[i4]?.[j - 1] ?? Infinity);
          const current = variance[l]?.[j] ?? Infinity;
          if (current >= candidate) {
            const lrow = lower[l];
            const vrow = variance[l];
            if (lrow) lrow[j] = lowerClassLimit;
            if (vrow) vrow[j] = candidate;
          }
        }
      }
    }
    const lrow = lower[l];
    const vrow = variance[l];
    if (lrow) lrow[1] = 1;
    if (vrow) vrow[1] = v;
  }
  const breaks = new Array<number>(k + 1).fill(0);
  breaks[k] = sorted[n - 1] ?? 0;
  breaks[0] = sorted[0] ?? 0;
  let countNum = k;
  let index = n;
  while (countNum > 1) {
    const limit = (lower[index]?.[countNum] ?? 1) - 1;
    breaks[countNum - 1] = sorted[limit] ?? 0;
    index = limit;
    countNum -= 1;
  }
  return breaks;
}

/**
 * Class boundaries, ascending, from the minimum to the maximum: k classes give k + 1 numbers.
 * Duplicate boundaries (ties in the data) are merged, so there may be fewer classes than asked.
 */
export function classBreaks(values: readonly number[], method: Exclude<ClassMethod, 'continuous'>, k: number): number[] {
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return [];
  const min = sorted[0] ?? 0;
  const max = sorted[sorted.length - 1] ?? 0;
  if (min === max) return [min, max];
  const classes = Math.max(2, Math.min(k, sorted.length));
  let breaks: number[];
  if (method === 'equal') breaks = Array.from({ length: classes + 1 }, (_, i) => min + ((max - min) * i) / classes);
  else if (method === 'quantile') breaks = Array.from({ length: classes + 1 }, (_, i) => quantile(sorted, i / classes));
  else breaks = jenksBreaks(sorted, classes);
  breaks[0] = min;
  breaks[breaks.length - 1] = max;
  return breaks.filter((b, i) => i === 0 || b > (breaks[i - 1] ?? -Infinity));
}

/** Index of the class `value` falls in: [b0, b1), [b1, b2), … with the last class closed. */
export function classOf(value: number, breaks: readonly number[]): number {
  const classes = breaks.length - 1;
  if (classes <= 0) return 0;
  for (let i = 1; i < classes; i += 1) if (value < (breaks[i] ?? Infinity)) return i - 1;
  return classes - 1;
}

// ---------------------------------------------------------------------------------------------
// Colour
// ---------------------------------------------------------------------------------------------

export interface Palette {
  id: string;
  label: string;
  kind: 'sequential' | 'diverging';
  /** Nine stops from low to high. */
  stops: readonly string[];
}

/** ColorBrewer (Cynthia Brewer, Apache 2.0) nine-class schemes, plus viridis and magma (CC0). */
export const PALETTES: readonly Palette[] = [
  { id: 'blues', label: 'Blues', kind: 'sequential', stops: ['#f7fbff', '#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#08519c', '#08306b'] },
  { id: 'greens', label: 'Greens', kind: 'sequential', stops: ['#f7fcf5', '#e5f5e0', '#c7e9c0', '#a1d99b', '#74c476', '#41ab5d', '#238b45', '#006d2c', '#00441b'] },
  { id: 'oranges', label: 'Oranges', kind: 'sequential', stops: ['#fff5eb', '#fee6ce', '#fdd0a2', '#fdae6b', '#fd8d3c', '#f16913', '#d94801', '#a63603', '#7f2704'] },
  { id: 'reds', label: 'Reds', kind: 'sequential', stops: ['#fff5f0', '#fee0d2', '#fcbba1', '#fc9272', '#fb6a4a', '#ef3b2c', '#cb181d', '#a50f15', '#67000d'] },
  { id: 'purples', label: 'Purples', kind: 'sequential', stops: ['#fcfbfd', '#efedf5', '#dadaeb', '#bcbddc', '#9e9ac8', '#807dba', '#6a51a3', '#54278f', '#3f007d'] },
  { id: 'ylgnbu', label: 'Yellow–green–blue', kind: 'sequential', stops: ['#ffffd9', '#edf8b1', '#c7e9b4', '#7fcdbb', '#41b6c4', '#1d91c0', '#225ea8', '#253494', '#081d58'] },
  { id: 'ylorrd', label: 'Yellow–orange–red', kind: 'sequential', stops: ['#ffffcc', '#ffeda0', '#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c', '#bd0026', '#800026'] },
  { id: 'viridis', label: 'Viridis', kind: 'sequential', stops: ['#440154', '#472d7b', '#3b528b', '#2c728e', '#21918c', '#28ae80', '#5ec962', '#addc30', '#fde725'] },
  { id: 'magma', label: 'Magma', kind: 'sequential', stops: ['#000004', '#1c1044', '#4f127b', '#812581', '#b5367a', '#e55964', '#fb8761', '#fec287', '#fcfdbf'] },
  { id: 'rdbu', label: 'Red–blue (diverging)', kind: 'diverging', stops: ['#b2182b', '#d6604d', '#f4a582', '#fddbc7', '#f7f7f7', '#d1e5f0', '#92c5de', '#4393c3', '#2166ac'] },
  { id: 'brbg', label: 'Brown–teal (diverging)', kind: 'diverging', stops: ['#8c510a', '#bf812d', '#dfc27d', '#f6e8c3', '#f5f5f5', '#c7eae5', '#80cdc1', '#35978f', '#01665e'] },
  { id: 'piyg', label: 'Pink–green (diverging)', kind: 'diverging', stops: ['#c51b7d', '#de77ae', '#f1b6da', '#fde0ef', '#f7f7f7', '#e6f5d0', '#b8e186', '#7fbc41', '#4d9221'] },
];

export const paletteById = (id: string): Palette | undefined => PALETTES.find((p) => p.id === id);

const hexToRgb = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const rgbToHex = ([r, g, b]: [number, number, number]): string => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** Colour at t ∈ [0, 1] along the palette. Sequential ramps skip their near-white first stop. */
export function colorAt(palette: Palette, t: number, reverse = false): string {
  const clamped = Math.max(0, Math.min(1, reverse ? 1 - t : t));
  const start = palette.kind === 'sequential' ? 0.12 : 0;
  const pos = (start + clamped * (1 - start)) * (palette.stops.length - 1);
  const i = Math.min(palette.stops.length - 2, Math.floor(pos));
  const f = pos - i;
  const a = hexToRgb(palette.stops[i] ?? '#000000');
  const b = hexToRgb(palette.stops[i + 1] ?? '#000000');
  return rgbToHex([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]);
}

/** k colours spread evenly along the palette. */
export const sampleColors = (palette: Palette, k: number, reverse = false): string[] =>
  Array.from({ length: k }, (_, i) => colorAt(palette, k === 1 ? 1 : i / (k - 1), reverse));

/** "1,410", "3.4", "0.012", "1.4B" — short enough for a legend, precise enough to tell classes apart. */
export function formatValue(value: number, span: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e6) return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  const decimals = span >= 100 ? 0 : span >= 10 ? 1 : span >= 1 ? 2 : 3;
  return value.toLocaleString('en-US', { maximumFractionDigits: decimals, minimumFractionDigits: 0 });
}

export interface LegendClass {
  color: string;
  label: string;
  /** Countries in this class. */
  count: number;
}

export interface ColorScale {
  colorOf: (value: number) => string;
  method: ClassMethod;
  /** Discrete classes, or empty for a continuous ramp. */
  classes: LegendClass[];
  min: number;
  max: number;
  /** Colours for the continuous legend bar, low to high. */
  gradient: string[];
}

export interface ScaleOptions {
  method: ClassMethod;
  classes: number;
  palette: Palette;
  reverse: boolean;
}

export function makeScale(values: readonly number[], { method, classes, palette, reverse }: ScaleOptions): ColorScale {
  const finite = values.filter(Number.isFinite);
  const min = finite.length ? Math.min(...finite) : 0;
  const max = finite.length ? Math.max(...finite) : 0;
  const span = max - min;
  const gradient = sampleColors(palette, 9, reverse);
  if (method === 'continuous' || finite.length === 0) {
    return { method: 'continuous', classes: [], min, max, gradient, colorOf: (v) => colorAt(palette, span > 0 ? (v - min) / span : 1, reverse) };
  }
  const breaks = classBreaks(finite, method, classes);
  const k = Math.max(1, breaks.length - 1);
  const colors = sampleColors(palette, k, reverse);
  const counts = new Array<number>(k).fill(0);
  for (const v of finite) counts[classOf(v, breaks)] = (counts[classOf(v, breaks)] ?? 0) + 1;
  const legend: LegendClass[] = colors.map((color, i) => ({
    color,
    label: `${formatValue(breaks[i] ?? min, span)} – ${formatValue(breaks[i + 1] ?? max, span)}`,
    count: counts[i] ?? 0,
  }));
  return { method, classes: legend, min, max, gradient, colorOf: (v) => colors[classOf(v, breaks)] ?? colors[0] ?? '#000000' };
}

// ---------------------------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------------------------

export interface DrawnCountry {
  id: string;
  name: string;
  d: string;
  value: number | null;
  fill: string | null;
}

export interface ChoroplethMap {
  /** [x, y, width, height] of the map area, cropped to what is drawn. */
  viewBox: [number, number, number, number];
  sphere: string;
  graticule: string;
  countries: DrawnCountry[];
  projection: GeoProjection;
}

export interface RenderOptions {
  shapes: readonly CountryShape[];
  projection: ProjectionInfo;
  values: ReadonlyMap<string, number>;
  scale: ColorScale;
  hideAntarctica: boolean;
  graticule: boolean;
}

const PAD = 8;

/** Display name for an outline: the ISO-style full name where known, else Natural Earth's. */
export const countryName = (shape: Pick<CountryShape, 'id' | 'name'>): string => countryInfo(shape.id)?.name ?? shape.name;

export function renderChoropleth({ shapes, projection: info, values, scale, hideAntarctica, graticule }: RenderOptions): ChoroplethMap {
  const { projection, height } = fitProjection(info, info.defaultCentre);
  const path = geoPath(projection);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const countries: DrawnCountry[] = [];
  for (const shape of shapes) {
    if (hideAntarctica && shape.id === '010') continue;
    const geometry: MultiPolygon = landMultiPolygon(shape.polygons);
    const d = path(geometry) ?? '';
    if (d === '') continue;
    const [[bx0, by0], [bx1, by1]] = path.bounds(geometry);
    if ([bx0, by0, bx1, by1].every(Number.isFinite)) {
      x0 = Math.min(x0, bx0);
      y0 = Math.min(y0, by0);
      x1 = Math.max(x1, bx1);
      y1 = Math.max(y1, by1);
    }
    const value = values.get(shape.id) ?? null;
    countries.push({ id: shape.id, name: countryName(shape), d, value, fill: value === null ? null : scale.colorOf(value) });
  }
  const sphere = path({ type: 'Sphere' }) ?? '';
  // Antarctica hidden: crop the empty band it leaves. Otherwise keep the whole globe outline.
  const viewBox: ChoroplethMap['viewBox'] =
    hideAntarctica && Number.isFinite(x0)
      ? [Math.floor(x0 - PAD), Math.floor(y0 - PAD), Math.ceil(x1 - x0 + 2 * PAD), Math.ceil(y1 - y0 + 2 * PAD)]
      : [0, 0, 960, height];
  return { viewBox, sphere, graticule: graticule ? (path(geoGraticule().step([30, 30])()) ?? '') : '', countries, projection };
}

// ---------------------------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------------------------

export const CHOROPLETH_EXPORT_COLORS = {
  background: '#ffffff',
  ocean: '#f4f7fa',
  outline: '#c8cfdb',
  graticule: '#e2e6ee',
  missing: '#e2e6ee',
  border: '#ffffff',
  text: '#1f2933',
  muted: '#5b6577',
} as const;

const xml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface LegendBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Layout of the title (top) and legend (bottom) around the map, in map units. */
export function frameLayout(map: ChoroplethMap, title: string): { viewBox: [number, number, number, number]; titleY: number; legend: LegendBox } {
  const [x, y, w, h] = map.viewBox;
  const titleH = title.trim() ? 40 : 0;
  const legendH = 64;
  return { viewBox: [x, y - titleH, w, h + titleH + legendH], titleY: y - titleH + 26, legend: { x: x + PAD, y: y + h + 8, width: Math.min(w - 2 * PAD, 640), height: legendH - 16 } };
}

/** A standalone SVG of the map, title and legend, with literal colours for a downloaded file. */
export function exportChoroplethSvg(map: ChoroplethMap, scale: ColorScale, title: string, legendTitle: string, missingCount: number): string {
  const C = CHOROPLETH_EXPORT_COLORS;
  const { viewBox, titleY, legend } = frameLayout(map, title);
  const [vx, vy, vw, vh] = viewBox;
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${vw} ${vh}" width="${vw}" height="${vh}" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif">`,
    `<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="${C.background}"/>`,
    `<path d="${map.sphere}" fill="${C.ocean}" stroke="${C.outline}" stroke-width="1"/>`,
  ];
  if (map.graticule) out.push(`<path d="${map.graticule}" fill="none" stroke="${C.graticule}" stroke-width="0.6"/>`);
  for (const c of map.countries) out.push(`<path d="${c.d}" fill="${c.fill ?? C.missing}" stroke="${C.border}" stroke-width="0.5"><title>${xml(c.name)}${c.value === null ? ': no data' : `: ${c.value}`}</title></path>`);
  if (title.trim()) out.push(`<text x="${vx + PAD}" y="${titleY}" font-size="20" font-weight="600" fill="${C.text}">${xml(title.trim())}</text>`);
  out.push(...legendSvg(scale, legendTitle, legend, missingCount, C.text, C.muted, C.missing));
  out.push('</svg>');
  return out.join('');
}

/** Legend markup (swatches or a gradient bar) as SVG strings, shared by export and tests. */
export function legendSvg(scale: ColorScale, legendTitle: string, box: LegendBox, missingCount: number, text: string, muted: string, missing: string): string[] {
  const out: string[] = [];
  const { x, y, width } = box;
  out.push(`<text x="${x}" y="${y + 10}" font-size="12" font-weight="600" style="fill:${text}">${xml(legendTitle.trim() || 'Value')}</text>`);
  const rowY = y + 18;
  const span = scale.max - scale.min;
  if (scale.classes.length > 0) {
    const sw = Math.min(110, (width - 90) / scale.classes.length);
    scale.classes.forEach((c, i) => {
      out.push(`<rect x="${x + i * sw}" y="${rowY}" width="${sw - 2}" height="12" fill="${c.color}"/>`);
      out.push(`<text x="${x + i * sw}" y="${rowY + 26}" font-size="10" style="fill:${muted}">${xml(c.label)}</text>`);
    });
  } else {
    const barW = Math.min(320, width - 90);
    const id = 'choropleth-gradient';
    out.push(`<defs><linearGradient id="${id}">${scale.gradient.map((g, i) => `<stop offset="${(i / (scale.gradient.length - 1)) * 100}%" stop-color="${g}"/>`).join('')}</linearGradient></defs>`);
    out.push(`<rect x="${x}" y="${rowY}" width="${barW}" height="12" fill="url(#${id})"/>`);
    out.push(`<text x="${x}" y="${rowY + 26}" font-size="10" style="fill:${muted}">${xml(formatValue(scale.min, span))}</text>`);
    out.push(`<text x="${x + barW}" y="${rowY + 26}" font-size="10" style="fill:${muted}" text-anchor="end">${xml(formatValue(scale.max, span))}</text>`);
  }
  if (missingCount > 0) {
    const mx = x + width - 80;
    out.push(`<rect x="${mx}" y="${rowY}" width="20" height="12" style="fill:${missing}"/>`);
    out.push(`<text x="${mx}" y="${rowY + 26}" font-size="10" style="fill:${muted}">No data</text>`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Example
// ---------------------------------------------------------------------------------------------

/**
 * Population in millions, 2023, approximate and rounded (UN World Population Prospects). Must
 * match `example.input` in choropleth-map-maker.mdx.
 */
export const CHOROPLETH_EXAMPLE = `country,population_millions
China,1410
India,1429
United States,340
Indonesia,278
Pakistan,240
Nigeria,224
Brazil,216
Bangladesh,173
Russia,144
Mexico,128
Ethiopia,127
Japan,124
Philippines,117
Egypt,113
DR Congo,102
Vietnam,99
Iran,89
Turkey,85
Germany,84
Thailand,72
United Kingdom,68
Tanzania,67
France,65
South Africa,60
Italy,59
Kenya,55
Myanmar,54
Colombia,52
South Korea,52
Uganda,48
Sudan,48
Spain,48
Argentina,46
Algeria,46
Iraq,45
Afghanistan,42
Poland,41
Canada,39
Morocco,38
Saudi Arabia,37
Ukraine,37
Angola,37
Uzbekistan,35
Peru,34
Malaysia,34
Ghana,34
Mozambique,34
Yemen,34
Nepal,31
Madagascar,30
Venezuela,28
Australia,27
Cameroon,28
North Korea,26
Niger,27
Mali,23
Chile,20
Kazakhstan,20
Romania,19
Netherlands,18
Ecuador,18
Sweden,10
Norway,5
Mongolia,3
Greenland,0.06
Iceland,0.4`;
