import { describe, it, expect } from 'vitest';
import { COUNTRIES_50M } from './data/countries50m';
import { DISPUTED_AREAS } from './data/disputedAreas';
import {
  NO_COUNTRY,
  VIEWPOINTS,
  areaBbox,
  areasCsv,
  assignment,
  differsFromGround,
  exportDisputedSvg,
  filterAreas,
  indexCountries,
  isViewpoint,
  mergedLayers,
  prepareAreas,
  readingFor,
  ringsPath,
  viewGroups,
  type DisputedArea,
} from './disputedBorders';

const countries = indexCountries(COUNTRIES_50M);
const areas = prepareAreas(DISPUTED_AREAS);
const area = (id: string): DisputedArea => {
  const found = areas.find((a) => a.id === id);
  if (!found) throw new Error(`no area ${id}`);
  return found;
};
const shown = (id: string, view: string) => assignment(area(id), view, countries).label;

describe('prepared data', () => {
  it('has unique ids, a description and drawable rings for every area', () => {
    expect(new Set(areas.map((a) => a.id)).size).toBe(areas.length);
    expect(areas.length).toBeGreaterThan(90);
    for (const a of areas) {
      expect(a.description.endsWith('.')).toBe(true);
      expect(a.rings.length).toBeGreaterThan(0);
      expect(ringsPath(a.rings)).not.toContain('NaN');
    }
  });

  it('drops settled or whole-state entries and expands abbreviations', () => {
    expect(areas.map((a) => a.id)).not.toEqual(expect.arrayContaining(['artsakh']));
    expect(areas.some((a) => a.id === 'hans-island' || a.id === 'belize')).toBe(false);
    expect(area('crimea').description).toBe('Administered by Russia; claimed by Ukraine.');
    expect(areas.filter((a) => /Admin\.|U\.S\.A|U\.K\./.test(a.description))).toEqual([]);
  });

  it('sorts areas into kinds', () => {
    expect(area('crimea').category).toBe('claimed');
    expect(area('abkhazia').category).toBe('self');
    expect(area('north-borneo').category).toBe('claimed');
    expect(area('spratly-is').category).toBe('unclear');
    expect(area('baykonur').category).toBe('special');
  });

  it('has further reading for every area, with safe links', () => {
    expect(areas.filter((a) => readingFor(a.id).length === 0).map((a) => a.id)).toEqual([]);
    expect(areas.flatMap((a) => readingFor(a.id)).filter((s) => !s.url.startsWith('https://en.wikipedia.org/wiki/') || /[ "<>]/.test(s.url))).toEqual([]);
    expect(readingFor('spratly-is')[0]?.title).toBe('Spratly Islands');
    expect(readingFor('crimea').map((s) => s.title)).toEqual(['Crimea', 'Political status of Crimea']);
    expect(readingFor('nope')).toEqual([]);
  });

  it('only refers to viewpoints that can be chosen', () => {
    const codes = new Set(VIEWPOINTS.map((v) => v.code));
    expect(areas.flatMap((a) => Object.keys(a.views)).filter((v) => !codes.has(v))).toEqual([]);
    expect(isViewpoint('IN')).toBe(true);
    expect(isViewpoint('')).toBe(true);
    expect(isViewpoint('ZZ')).toBe(false);
    expect(isViewpoint(5)).toBe(false);
  });
});

describe('viewpoints', () => {
  it('assigns areas as each viewpoint records them', () => {
    expect(shown('crimea', '')).toBe('Russian Federation');
    expect(shown('crimea', 'RU')).toBe('Russian Federation');
    expect(shown('crimea', 'US')).toBe('Ukraine');
    expect(shown('aksai-chin', 'IN')).toBe('India');
    expect(shown('aksai-chin', 'CN')).toBe('China');
    expect(shown('taiwan', 'CN')).toBe('China');
    expect(shown('w-sahara', 'US')).toBe('Morocco');
    expect(shown('w-sahara', 'IL')).toBe('Morocco');
    for (const id of ['donetsk-people-s-republic', 'luhansk-people-s-republic']) {
      expect(shown(id, '')).toMatch(/Russia/);
      expect(shown(id, 'RU')).toMatch(/Russia/);
      expect(shown(id, 'US')).toBe('Ukraine');
    }
    expect(shown('golan-heights', 'GB')).toBe(NO_COUNTRY);
    expect(shown('gibraltar', '')).toBe('United Kingdom');
    expect(shown('abkhazia', '')).toBe('Self-governing (Abkhazia)');
    expect(shown('abkhazia', 'US')).toBe(NO_COUNTRY);
    expect(shown('crimea', 'nonsense')).toBe('Russian Federation');
  });

  it('knows where a view differs and groups all the views', () => {
    expect(differsFromGround(area('crimea'), 'US', countries)).toBe(true);
    expect(differsFromGround(area('crimea'), 'RU', countries)).toBe(false);
    expect(differsFromGround(area('crimea'), '', countries)).toBe(false);
    const groups = viewGroups(area('crimea'), countries);
    expect(groups.map((g) => [g.label, g.views.length])).toEqual([
      ['Ukraine', 30],
      ['Russian Federation', 1],
    ]);
  });
});

describe('filtering, geometry and export', () => {
  const all = { query: '', category: '' as const, view: '', onlyDiffering: false };

  it('filters by text, kind and difference', () => {
    expect(filterAreas(areas, all, countries)).toHaveLength(areas.length);
    expect(filterAreas(areas, { ...all, query: '  CRIMEA ' }, countries).map((a) => a.id)).toEqual(['crimea']);
    expect(filterAreas(areas, { ...all, query: 'zzzz' }, countries)).toEqual([]);
    expect(filterAreas(areas, { ...all, query: 'x'.repeat(100_000) }, countries)).toEqual([]);
    expect(filterAreas(areas, { ...all, query: 'Šarengrad' }, countries)).toHaveLength(1);
    expect(filterAreas(areas, { ...all, category: 'special' }, countries).every((a) => a.category === 'special')).toBe(true);
    const india = filterAreas(areas, { ...all, view: 'IN', onlyDiffering: true }, countries);
    expect(india.map((a) => a.id)).toContain('aksai-chin');
    expect(india.map((a) => a.id)).not.toContain('crimea-nope');
    expect(india.length).toBeLessThan(areas.length);
    // Without a viewpoint there is nothing to differ from.
    expect(filterAreas(areas, { ...all, onlyDiffering: true }, countries)).toHaveLength(areas.length);
  });

  it('frames small areas with their surroundings', () => {
    const [w, s, e, n] = areaBbox(area('gibraltar'));
    expect(e - w).toBeGreaterThan(3.99);
    expect(n - s).toBeGreaterThan(3.99);
  });

  it('writes CSV with quoting, with or without a viewpoint', () => {
    const csv = areasCsv([area('crimea')], 'US', countries);
    expect(csv.split('\n')[0]).toBe('Area,Continent,Situation,On the ground,Shown by United States as,Further reading');
    expect(csv).toContain('Crimea,Europe,Administered by Russia; claimed by Ukraine.,Russian Federation,Ukraine');
    expect(areasCsv([area('kosovo')], '', countries)).toContain('"');
    expect(areasCsv([], '', countries).split('\n')).toEqual(['Area,Continent,Situation,On the ground,Further reading', expect.stringContaining('Disclaimer: Not an official map.')]);
  });

  it('merges every area into the country a view assigns it to', () => {
    const us = mergedLayers(areas, 'US', countries);
    expect(us.fills).toHaveLength(areas.length);
    expect(us.fills.find((f) => f.id === 'crimea')?.country).toBe('UKR');
    expect(mergedLayers(areas, 'RU', countries).fills.find((f) => f.id === 'crimea')?.country).toBe('RUS');
    expect(us.owners).toContain('UKR');
    expect(new Set(us.owners).size).toBe(us.owners.length);
  });

  it('exports a standalone SVG with literal colours', () => {
    const svg = exportDisputedSvg({
      view: { x: 0, y: 0, width: 100, height: 50 },
      width: 1600,
      height: 800,
      countries: [{ d: 'M0 0L1 1Z', color: 1 }],
      areas: [{ d: 'M0 0L2 2Z', color: 0, selected: true }],
      caption: 'A <view> & more',
    });
    expect(svg).toContain('A &lt;view&gt; &amp; more');
    expect(svg).toContain('Not an official map. No endorsement implied.');
    expect(svg).toContain('stroke-dasharray');
    expect(svg).not.toContain('var(');
  });
});
