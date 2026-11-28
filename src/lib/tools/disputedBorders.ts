import type { Country50 } from './data/countries50m';
import type { DisputedAreaData } from './data/disputedAreas';
import { DISPUTED_ARTICLES } from './data/disputedSources';
import { project } from './geoMap';
import type { BBox } from './geoGeometry';

/**
 * The Disputed Borders Map's logic: which areas are disputed, who holds each on the ground, and
 * which country a given national viewpoint shows it as part of. The facts come from Natural
 * Earth; the corrections to them are written here, in one reviewable place. Pure, no DOM.
 */

/** Settled or ended since the data was drawn, or (Belize) a claim on a whole state that no viewpoint draws differently. */
const OMITTED = new Set(['artsakh', 'hans-island', 'belize']);

const NAMES: Record<string, string> = {
  'luhansk-people-s-republic': 'Luhansk (separatist-held area from 2014)',
  'donetsk-people-s-republic': 'Donetsk (separatist-held area from 2014)',
  'w-sahara': 'Western Sahara (Moroccan-held part)',
  'w-sahara-2': 'Western Sahara (Polisario-held part)',
  'ilemi-triange': 'Ilemi Triangle (northern part)',
};

/** Descriptions replacing missing or out-of-date notes. Neutral wording: who holds, who claims. */
const NOTES: Record<string, string> = {
  israel: 'Not recognised as a state by a number of countries, whose viewpoints show it as Palestine.',
  gaza: 'Palestinian territory at the centre of the Israeli–Palestinian conflict. Since the October 2025 ceasefire Israeli forces have held more than half of it, and control remains contested.',
  'west-bank': 'Occupied by Israel since 1967, with limited Palestinian self-government in parts; claimed by Palestine.',
  kosovo: 'Self-governing since declaring independence in 2008; recognised by many states but not all, and claimed by Serbia.',
  ceuta: 'Administered by Spain; claimed by Morocco.',
  melilla: 'Administered by Spain; claimed by Morocco.',
  'dragonja-river': 'Land along the Dragonja claimed by both Croatia and Slovenia. A 2017 arbitration ruling put the border on the river; Croatia does not accept that ruling.',
  'cyprus-u-n-buffer-zone': 'Buffer zone patrolled by the United Nations between the two parts of Cyprus.',
  'ilemi-triange': 'Part of the Ilemi Triangle, contested between South Sudan and Kenya.',
  'vukovar-island': 'Island in the Danube claimed by both Croatia and Serbia.',
  'sarengrad-island': 'Island in the Danube claimed by both Croatia and Serbia.',
  'north-borneo': 'Administered by Malaysia as the state of Sabah; the Philippines maintains a claim.',
  'scarborough-reef': 'Reef in the South China Sea claimed by China, the Philippines and Taiwan; China controls access.',
  'luhansk-people-s-republic': 'Held by Russia, which declared its annexation in 2022; claimed by Ukraine and widely recognised as part of it.',
  'donetsk-people-s-republic': 'Held by Russia, which declared its annexation in 2022; claimed by Ukraine and widely recognised as part of it.',
  'tiran-and-sanafir-is': 'Egypt agreed in 2016–17 to transfer the islands to Saudi Arabia; in 2025 the handover was reported as still not finalised.',
  'br-indian-ocean-ter': 'Administered by the United Kingdom. A 2025 agreement to transfer sovereignty to Mauritius had not been ratified as of November 2026.',
  'diego-garcia-nsf': 'Military base used by the United States. A 2025 UK–Mauritius agreement covering it had not been ratified as of November 2026.',
};

/** Viewpoint changes newer than the data: the United States (2020) and Israel (2023) recognised Moroccan sovereignty. */
const VIEW_FIXES: Record<string, Record<string, string>> = {
  'w-sahara': { US: 'MAR', IL: 'MAR' },
  'w-sahara-2': { US: 'MAR', IL: 'MAR' },
};

/**
 * The data draws these as self-governing republics. Russia holds them and declared their annexation
 * in 2022, so Russia is the holder, its viewpoint shows them as Russian and the others as Ukrainian.
 */
const ANNEXED = new Set(['luhansk-people-s-republic', 'donetsk-people-s-republic']);

/** Territories that are drawn as part of a country. */
const SAME_AS: Record<string, string> = { GIB: 'GBR', UMI: 'USA' };

/** What to call a holder that is not a country in the outlines. */
const HOLDERS: Record<string, string> = {
  B35: 'Self-governing (Abkhazia)',
  B37: 'Self-governing (South Ossetia)',
  CNM: 'United Nations buffer zone',
  USG: 'United States (leased base)',
  KAB: 'Kazakhstan (leased to Russia)',
};

export const NO_COUNTRY = 'No single country';

export interface Viewpoint {
  code: string;
  name: string;
}

/** The empty code is the situation on the ground. The rest are in alphabetical order. */
export const GROUND: Viewpoint = { code: '', name: 'Control on the ground' };

export const VIEWPOINTS: readonly Viewpoint[] = [
  GROUND,
  ...(
    [
      ['AR', 'Argentina'],
      ['BD', 'Bangladesh'],
      ['BR', 'Brazil'],
      ['CN', 'China'],
      ['EG', 'Egypt'],
      ['FR', 'France'],
      ['DE', 'Germany'],
      ['GR', 'Greece'],
      ['IN', 'India'],
      ['ID', 'Indonesia'],
      ['IL', 'Israel'],
      ['IT', 'Italy'],
      ['JP', 'Japan'],
      ['MA', 'Morocco'],
      ['NP', 'Nepal'],
      ['NL', 'Netherlands'],
      ['PK', 'Pakistan'],
      ['PS', 'Palestine'],
      ['PL', 'Poland'],
      ['PT', 'Portugal'],
      ['RU', 'Russia'],
      ['SA', 'Saudi Arabia'],
      ['KO', 'South Korea'],
      ['ES', 'Spain'],
      ['SE', 'Sweden'],
      ['TW', 'Taiwan'],
      ['TR', 'Turkey'],
      ['UA', 'Ukraine'],
      ['GB', 'United Kingdom'],
      ['US', 'United States'],
      ['VN', 'Vietnam'],
    ] as const
  ).map(([code, name]) => ({ code, name })),
];

export const isViewpoint = (code: unknown): code is string => typeof code === 'string' && VIEWPOINTS.some((v) => v.code === code);

export type Category = 'claimed' | 'self' | 'unclear' | 'special';

export const CATEGORIES: readonly { id: Category; label: string }[] = [
  { id: 'claimed', label: 'Held by one, claimed by another' },
  { id: 'self', label: 'Self-governing' },
  { id: 'unclear', label: 'Unclear or shared' },
  { id: 'special', label: 'Leases and buffer zones' },
];

export interface DisputedArea extends DisputedAreaData {
  category: Category;
  description: string;
}

function categoryOf(area: DisputedAreaData, description: string): Category {
  if (area.type === 'Lease' || area.type === 'Overlay') return 'special';
  if (area.type === 'Breakaway' && area.id !== 'north-borneo') return 'self';
  if (/self.?admin|self-governing/i.test(description)) return 'self';
  return area.type === 'Indeterminate' ? 'unclear' : 'claimed';
}

/** Spells out the data's abbreviations. */
const tidyNote = (note: string): string =>
  note
    .replace(/Self admin\.;/gi, 'Self-governing;')
    .replace(/Admin\.? [Bb]y/g, 'Administered by')
    .replace(/U\.K\./g, 'the United Kingdom')
    .replace(/U\.S\.A\.?/g, 'the United States')
    .replace(/Claimed by/g, 'claimed by')
    .replace(/^claimed by/, 'Claimed by')
    .replace(/([^.])$/, '$1.');

export function prepareAreas(data: readonly DisputedAreaData[]): DisputedArea[] {
  return data
    .filter((a) => !OMITTED.has(a.id))
    .map((original) => {
      const a = ANNEXED.has(original.id)
        ? {
            ...original,
            type: 'Disputed',
            owner: 'RUS',
            views: Object.fromEntries(VIEWPOINTS.filter((v) => v.code).map((v) => [v.code, v.code === 'RU' ? 'RUS' : 'UKR'])),
          }
        : original;
      const description = NOTES[a.id] ?? (a.note ? tidyNote(a.note) : 'Listed as disputed by Natural Earth.');
      return { ...a, name: NAMES[a.id] ?? a.name, views: { ...a.views, ...VIEW_FIXES[a.id] }, description, category: categoryOf(a, description) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type CountryIndex = ReadonlyMap<string, Country50>;

export const indexCountries = (countries: readonly Country50[]): CountryIndex => new Map(countries.map((c) => [c.code, c]));

export interface Assignment {
  /** The country whose colour the area takes, or null when no country is shown. */
  country: string | null;
  /** What to call it. */
  label: string;
}

/** Who a viewpoint shows the area as part of. The empty view is control on the ground. */
export function assignment(area: DisputedArea, view: string, countries: CountryIndex): Assignment {
  const raw = (view && area.views[view]) || area.owner;
  const code = SAME_AS[raw] ?? raw;
  const country = countries.get(code);
  if (country) return { country: code, label: country.name };
  if (view === '' && HOLDERS[raw]) return { country: null, label: HOLDERS[raw] };
  return { country: null, label: NO_COUNTRY };
}

export const differsFromGround = (area: DisputedArea, view: string, countries: CountryIndex): boolean =>
  view !== '' && assignment(area, view, countries).label !== assignment(area, '', countries).label;

export interface ViewGroup {
  label: string;
  /** Viewpoint names that show it this way. */
  views: string[];
}

/** Every viewpoint's answer for one area, grouped by answer, the most common first. */
export function viewGroups(area: DisputedArea, countries: CountryIndex): ViewGroup[] {
  const groups = new Map<string, string[]>();
  for (const v of VIEWPOINTS) {
    if (v.code === '') continue;
    const { label } = assignment(area, v.code, countries);
    groups.set(label, [...(groups.get(label) ?? []), v.name]);
  }
  return [...groups].map(([label, views]) => ({ label, views })).sort((a, b) => b.views.length - a.views.length || a.label.localeCompare(b.label));
}

export interface AreaFilter {
  query: string;
  category: Category | '';
  view: string;
  onlyDiffering: boolean;
}

export function filterAreas(areas: readonly DisputedArea[], { query, category, view, onlyDiffering }: AreaFilter, countries: CountryIndex): DisputedArea[] {
  const q = query.trim().toLowerCase();
  return areas.filter(
    (a) =>
      (category === '' || a.category === category) &&
      (!onlyDiffering || view === '' || differsFromGround(a, view, countries)) &&
      (q === '' || `${a.name} ${a.description} ${a.continent} ${assignment(a, view, countries).label}`.toLowerCase().includes(q))
  );
}

/** Flat lon/lat rings as one Web Mercator path. */
export function ringsPath(rings: readonly (readonly number[])[]): string {
  let d = '';
  for (const ring of rings) {
    for (let i = 0; i + 1 < ring.length; i += 2) {
      const [x, y] = project(ring[i] ?? 0, ring[i + 1] ?? 0);
      d += `${i === 0 ? 'M' : 'L'}${Number(x.toFixed(3))} ${Number(y.toFixed(3))}`;
    }
    d += 'Z';
  }
  return d;
}

/** Smallest extent shown when jumping to an area, in degrees, so a tiny island keeps its surroundings. */
const MIN_SPAN = 4;

export function areaBbox(area: DisputedAreaData): BBox {
  let [west, south, east, north] = [180, 90, -180, -90];
  for (const ring of area.rings) {
    for (let i = 0; i + 1 < ring.length; i += 2) {
      west = Math.min(west, ring[i] ?? 0);
      east = Math.max(east, ring[i] ?? 0);
      south = Math.min(south, ring[i + 1] ?? 0);
      north = Math.max(north, ring[i + 1] ?? 0);
    }
  }
  const padX = Math.max(0, MIN_SPAN - (east - west)) / 2;
  const padY = Math.max(0, MIN_SPAN - (north - south)) / 2;
  return [west - padX, south - padY, east + padX, north + padY];
}

/** Soft fills for the nine map colours, readable under the outlines in the download too. */
export const MAP_COLORS = ['#f2d5a8', '#b9d7ea', '#c9e2b3', '#e6c6de', '#f4c2b8', '#d8d0ee', '#bfe3d7', '#efe3a1', '#d9cdbd'] as const;

export const colorOf = (code: string | null, countries: CountryIndex): number => (code ? (countries.get(code)?.color ?? 0) : 0);

const xml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * What "draw as one map" repaints. Each disputed area is outlined, the countries it belongs to are
 * painted again over that outline, then the area itself: the line between an area and its country
 * vanishes from both sides, and a border is left only where it meets someone else.
 */
export function mergedLayers(areas: readonly DisputedArea[], view: string, countries: CountryIndex): { fills: { id: string; country: string | null }[]; owners: string[] } {
  const fills = areas.map((a) => ({ id: a.id, country: assignment(a, view, countries).country }));
  return { fills, owners: [...new Set(fills.flatMap((f) => (f.country ? [f.country] : [])))] };
}

/** When the bundled data and corrections were put together. Change it whenever either is updated. */
export const DATA_AS_OF = 'November 2026';

/** Shown on the page, and carried on everything downloaded from it. */
export const DISCLAIMER = {
  title: 'Disclaimer: this is not an official or authoritative map',
  points: [
    `Data as of ${DATA_AS_OF}, when it was compiled. Later changes are not shown, and some entries may reflect an earlier situation.`,
    'Borders, names and territorial descriptions are shown for general information and education only. They take no side and imply no endorsement, recognition or opinion on the legal status of any country, territory or boundary.',
    'The data is a simplified third-party summary (Natural Earth) with some manual corrections. It may be incomplete, inaccurate or out of date, and "viewpoints" are not official government maps or statements.',
    'Do not rely on it for legal, political, navigational, surveying or commercial decisions. Some countries restrict how their borders may be depicted: check the law where you publish or share this map.',
  ],
  short: `Not an official map. No endorsement implied. May be inaccurate or out of date. Data as of ${DATA_AS_OF}.`,
} as const;

export interface Source {
  title: string;
  url: string;
}

/** Where the outlines and viewpoints come from. */
export const DATA_SOURCES: readonly Source[] = [
  { title: 'Natural Earth: disputed areas', url: 'https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-0-breakaway-disputed-areas/' },
  { title: 'The data file, including viewpoints', url: 'https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_10m_admin_0_disputed_areas.geojson' },
];

const wikipedia = (title: string): string => `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;

/** Further reading about one area. Links only: nothing is fetched until the reader follows one. */
export const readingFor = (id: string): Source[] => (DISPUTED_ARTICLES[id] ?? []).map((title) => ({ title, url: wikipedia(title) }));

export interface ExportInput {
  view: { x: number; y: number; width: number; height: number };
  width: number;
  height: number;
  countries: readonly { d: string; color: number }[];
  areas: readonly { d: string; color: number; selected: boolean }[];
  caption: string;
}

const fillOf = (color: number): string => MAP_COLORS[color - 1] ?? '#b5bcc6';

/** The current view as a standalone SVG with literal colours. */
export function exportDisputedSvg({ view, width, height, countries, areas, caption }: ExportInput): string {
  const px = view.width / width;
  const n = (v: number) => String(Number(v.toFixed(6)));
  const paths = countries.map((c) => `<path d="${c.d}" fill="${fillOf(c.color)}" stroke="#6b7480" stroke-width="${n(0.6 * px)}"/>`);
  const disputed = areas.map(
    (a) =>
      `<path d="${a.d}" fill="${fillOf(a.color)}" stroke="${a.selected ? '#0f151c' : '#a3211a'}" stroke-width="${n((a.selected ? 2.5 : 1.4) * px)}" stroke-dasharray="${n(5 * px)} ${n(3 * px)}"/>`
  );
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${n(view.x)} ${n(view.y)} ${n(view.width)} ${n(view.height)}" font-family="system-ui, sans-serif">`,
    `<title>${xml(caption)}</title>`,
    `<rect x="${n(view.x)}" y="${n(view.y)}" width="${n(view.width)}" height="${n(view.height)}" fill="#eaf2f8"/>`,
    ...paths,
    ...disputed,
    `<text x="${n(view.x + 12 * px)}" y="${n(view.y + view.height - 30 * px)}" font-size="${n(13 * px)}" fill="#8f1d17" stroke="#ffffff" stroke-width="${n(3 * px)}" paint-order="stroke">${xml(DISCLAIMER.short)}</text>`,
    `<text x="${n(view.x + 12 * px)}" y="${n(view.y + view.height - 12 * px)}" font-size="${n(14 * px)}" fill="#0f151c" stroke="#ffffff" stroke-width="${n(3 * px)}" paint-order="stroke">${xml(caption)}</text>`,
    '</svg>',
  ].join('');
}

const csvCell = (s: string): string => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function areasCsv(areas: readonly DisputedArea[], view: string, countries: CountryIndex): string {
  const viewName = VIEWPOINTS.find((v) => v.code === view)?.name ?? GROUND.name;
  const rows = areas.map((a) => [
    a.name,
    a.continent,
    a.description,
    assignment(a, '', countries).label,
    ...(view ? [assignment(a, view, countries).label] : []),
    readingFor(a.id)
      .map((s) => s.url)
      .join(' '),
  ]);
  const header = ['Area', 'Continent', 'Situation', 'On the ground', ...(view ? [`Shown by ${viewName} as`] : []), 'Further reading'];
  // The note goes last, so the first line is still the column names.
  return [header, ...rows, [`Disclaimer: ${DISCLAIMER.short}`]].map((r) => r.map(csvCell).join(',')).join('\n');
}
