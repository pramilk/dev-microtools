import { describe, it, expect } from 'vitest';
import {
  CHOROPLETH_EXAMPLE,
  PALETTES,
  classBreaks,
  classOf,
  colorAt,
  exportChoroplethSvg,
  formatValue,
  guessColumns,
  joinTable,
  makeScale,
  paletteById,
  parseTable,
  parseValue,
  renderChoropleth,
  sampleColors,
} from './choropleth';
import { COUNTRIES, matchCountry, normaliseCountryName } from './countryCodes';
import { WORLD_COUNTRIES } from './data/worldCountries110m';
import { projectionById } from './mapProjections';

const table = (text: string) => {
  const result = parseTable(text);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe('country codes', () => {
  it('covers every outline exactly once, with unique codes', () => {
    const ids = WORLD_COUNTRIES.map((c) => c.id).sort();
    expect(COUNTRIES.map((c) => c.id).sort()).toEqual(ids);
    const iso2 = COUNTRIES.map((c) => c.iso2).filter(Boolean);
    const iso3 = COUNTRIES.map((c) => c.iso3).filter(Boolean);
    expect(new Set(iso2).size).toBe(iso2.length);
    expect(new Set(iso3).size).toBe(iso3.length);
  });

  it('matches names, aliases, ISO alpha-2/alpha-3 and numeric codes', () => {
    for (const text of ['United States', 'United States of America', 'USA', 'us', 'U.S.', '840', 'America']) expect(matchCountry(text), text).toBe('840');
    expect(matchCountry('Korea, Republic of')).toBe('410');
    expect(matchCountry("Korea, Democratic People's Republic of")).toBe('408');
    expect(matchCountry('DR Congo')).toBe('180');
    expect(matchCountry('Congo')).toBe('178');
    expect(matchCountry('Côte d’Ivoire')).toBe('384');
    expect(matchCountry('cote divoire')).toBeUndefined();
    expect(matchCountry('Ivory Coast')).toBe('384');
    expect(matchCountry('Türkiye')).toBe('792');
    expect(matchCountry('the Netherlands')).toBe('528');
    expect(matchCountry('32')).toBe('032');
    expect(matchCountry('NA')).toBe('516');
    expect(matchCountry('Bosnia & Herzegovina')).toBe('070');
    expect(matchCountry('Kosovo')).toBe('kosovo');
    expect(matchCountry('Atlantis')).toBeUndefined();
    expect(matchCountry('  ')).toBeUndefined();
  });

  it('normalises accents, punctuation and a leading "the"', () => {
    expect(normaliseCountryName('  The Gambia ')).toBe('gambia');
    expect(normaliseCountryName('São Tomé & Príncipe')).toBe('sao tome and principe');
  });
});

describe('parseValue', () => {
  it('reads plain, signed, grouped, percent and currency values', () => {
    expect(parseValue('42')).toBe(42);
    expect(parseValue(' -3.5 ')).toBe(-3.5);
    expect(parseValue('−7')).toBe(-7);
    expect(parseValue('1,234,567.8')).toBe(1234567.8);
    expect(parseValue('12 %')).toBe(12);
    expect(parseValue('$3.40')).toBe(3.4);
    expect(parseValue('1 234')).toBe(1234);
    expect(parseValue('1e3')).toBe(1000);
  });

  it('treats blanks and missing-value markers as no value, and rejects text', () => {
    for (const text of ['', 'n/a', 'NA', 'null', '-', '..', 'abc', '1,5', '12abc']) expect(parseValue(text), text).toBeNull();
  });
});

describe('parseTable and guessColumns', () => {
  it('detects a header, the delimiter, and which columns hold countries and values', () => {
    const t = table('code\tyear\tname\tgdp\nFRA\t2023\tFrance\t3,030\nDEU\t2023\tGermany\t4,457');
    expect(t.hasHeader).toBe(true);
    expect(t.delimiter).toBe('\t');
    expect(t.headers).toEqual(['code', 'year', 'name', 'gdp']);
    expect(guessColumns(t)).toEqual({ country: 0, value: 1 });
  });

  it('reads headerless, semicolon-separated tables', () => {
    const t = table('France;67,8\nSpain;48');
    expect(t.hasHeader).toBe(false);
    expect(t.delimiter).toBe(';');
    expect(t.headers).toEqual(['Column 1', 'Column 2']);
    expect([...joinTable(t, 0, 1).values.values()]).toEqual([67.8, 48]);
    expect(parseValue('1.234,5', true)).toBe(1234.5);
  });

  it('puts the value column after a country column that is not first', () => {
    const t = table('rank,country,score\n1,Norway,0.96\n2,Switzerland,0.96');
    expect(guessColumns(t)).toEqual({ country: 1, value: 0 });
  });

  it('rejects empty and one-column input', () => {
    expect(parseTable('').ok).toBe(false);
    const one = parseTable('France\nSpain');
    expect(!one.ok && one.error).toMatch(/at least two columns/);
  });
});

describe('joinTable', () => {
  it('joins matched rows and reports unmatched, invalid and duplicate ones', () => {
    const t = table('country,value\nFrance,1\nAtlantis,2\nSpain,n/a\nGermany,abc\nFRA,9\nItaly,4');
    const joined = joinTable(t, 0, 1);
    expect([...joined.values.entries()]).toEqual([
      ['250', 1],
      ['380', 4],
    ]);
    expect(joined.unmatched).toEqual([{ row: 2, text: 'Atlantis' }]);
    expect(joined.invalid).toEqual([{ row: 4, text: 'Germany: "abc"' }]);
    expect(joined.duplicates).toEqual([{ row: 5, text: 'FRA' }]);
  });

  it('matches the whole example', () => {
    const t = table(CHOROPLETH_EXAMPLE);
    const cols = guessColumns(t);
    expect(cols).toEqual({ country: 0, value: 1 });
    const joined = joinTable(t, cols.country, cols.value);
    expect(joined.unmatched).toEqual([]);
    expect(joined.values.size).toBe(t.rows.length);
  });
});

describe('classification', () => {
  const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 100];

  it('makes equal intervals from min to max', () => {
    expect(classBreaks(values, 'equal', 3)).toEqual([1, 34, 67, 100]);
  });

  it('makes quantiles with about the same count per class', () => {
    const breaks = classBreaks(values, 'quantile', 4);
    expect(breaks[0]).toBe(1);
    expect(breaks[4]).toBe(100);
    const counts = [0, 0, 0, 0];
    for (const v of values) counts[classOf(v, breaks)] = (counts[classOf(v, breaks)] ?? 0) + 1;
    expect(counts.every((n) => n >= 2 && n <= 3)).toBe(true);
  });

  it('finds natural breaks at the gaps (Fisher–Jenks)', () => {
    const clustered = [1, 2, 3, 20, 21, 22, 50, 51, 52];
    expect(classBreaks(clustered, 'jenks', 3)).toEqual([1, 20, 50, 52]);
    const assigned = clustered.map((v) => classOf(v, classBreaks(clustered, 'jenks', 3)));
    expect(assigned).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2]);
  });

  it('merges tied breaks, and copes with one distinct value or none', () => {
    // Every quartile of [5, 5, 5, 5, 9] is 5, so four classes collapse into one.
    expect(classBreaks([5, 5, 5, 5, 9], 'quantile', 4)).toEqual([5, 9]);
    expect(classBreaks([3, 3, 3], 'equal', 5)).toEqual([3, 3]);
    expect(classBreaks([], 'jenks', 5)).toEqual([]);
    expect(classOf(3, [3, 3])).toBe(0);
  });

  it('puts the maximum in the last class and values below a break in the class before it', () => {
    expect(classOf(100, [1, 34, 67, 100])).toBe(2);
    expect(classOf(33.9, [1, 34, 67, 100])).toBe(0);
    expect(classOf(34, [1, 34, 67, 100])).toBe(1);
  });

  it('classifies a large dataset quickly', () => {
    const many = Array.from({ length: 400 }, (_, i) => (i * 7919) % 1000);
    const start = performance.now();
    expect(classBreaks(many, 'jenks', 7)).toHaveLength(8);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe('colour', () => {
  it('has nine valid stops per palette', () => {
    for (const p of PALETTES) {
      expect(p.stops).toHaveLength(9);
      for (const s of p.stops) expect(s).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('interpolates, skips the near-white start of sequential ramps, and reverses', () => {
    const blues = paletteById('blues');
    const rdbu = paletteById('rdbu');
    if (!blues || !rdbu) throw new Error('palettes');
    expect(colorAt(blues, 1)).toBe('#08306b');
    expect(colorAt(blues, 0)).not.toBe('#f7fbff');
    expect(colorAt(rdbu, 0)).toBe('#b2182b');
    expect(colorAt(rdbu, 0.5)).toBe('#f7f7f7');
    expect(colorAt(rdbu, 0, true)).toBe('#2166ac');
    expect(sampleColors(rdbu, 3)).toEqual(['#b2182b', '#f7f7f7', '#2166ac']);
  });

  it('formats legend values compactly', () => {
    expect(formatValue(1_410_000_000, 1e9)).toBe('1.4B');
    expect(formatValue(1410, 1400)).toBe('1,410');
    expect(formatValue(3.456, 5)).toBe('3.46');
    expect(formatValue(0.01234, 0.5)).toBe('0.012');
  });

  it('builds a classed scale with counts, and a continuous one', () => {
    const blues = paletteById('blues');
    if (!blues) throw new Error('palette');
    const scale = makeScale([1, 2, 3, 20, 21, 22, 50, 51, 52], { method: 'jenks', classes: 3, palette: blues, reverse: false });
    expect(scale.classes.map((c) => c.count)).toEqual([3, 3, 3]);
    expect(scale.classes[0]?.label).toBe('1 – 20');
    expect(scale.colorOf(52)).toBe(scale.classes[2]?.color);
    const continuous = makeScale([0, 10], { method: 'continuous', classes: 5, palette: blues, reverse: false });
    expect(continuous.classes).toEqual([]);
    expect(continuous.colorOf(10)).toBe('#08306b');
  });
});

describe('renderChoropleth', () => {
  const info = projectionById('equal-earth');
  if (!info) throw new Error('projection');
  const t = table(CHOROPLETH_EXAMPLE);
  const joined = joinTable(t, 0, 1);
  const blues = PALETTES[0];
  if (!blues) throw new Error('palette');
  const scale = makeScale([...joined.values.values()], { method: 'quantile', classes: 5, palette: blues, reverse: false });

  it('draws every country, colouring those with data and leaving the rest blank', () => {
    const map = renderChoropleth({ shapes: WORLD_COUNTRIES, projection: info, values: joined.values, scale, hideAntarctica: false, graticule: true });
    expect(map.countries).toHaveLength(WORLD_COUNTRIES.length);
    const india = map.countries.find((c) => c.id === '356');
    expect(india?.fill).toBe(scale.classes[4]?.color);
    expect(india?.name).toBe('India');
    expect(map.countries.find((c) => c.id === '250')?.fill).not.toBeNull();
    expect(map.countries.find((c) => c.id === '032')?.d).toMatch(/^M/);
    expect(map.countries.find((c) => c.id === '010')?.fill).toBeNull();
    expect(map.graticule).toMatch(/^M/);
  });

  it('hides Antarctica and crops the empty band it leaves', () => {
    const full = renderChoropleth({ shapes: WORLD_COUNTRIES, projection: info, values: joined.values, scale, hideAntarctica: false, graticule: false });
    const cropped = renderChoropleth({ shapes: WORLD_COUNTRIES, projection: info, values: joined.values, scale, hideAntarctica: true, graticule: false });
    expect(cropped.countries.some((c) => c.id === '010')).toBe(false);
    expect(cropped.viewBox[3]).toBeLessThan(full.viewBox[3] * 0.92);
    expect(full.graticule).toBe('');
  });

  it('exports a standalone SVG with the title, legend and escaped names', () => {
    const map = renderChoropleth({ shapes: WORLD_COUNTRIES, projection: info, values: joined.values, scale, hideAntarctica: true, graticule: false });
    const svg = exportChoroplethSvg(map, scale, 'Population <2023> & more', 'Millions', 10);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain('Population &lt;2023&gt; &amp; more');
    expect(svg).toContain('<title>Côte d&#39;Ivoire'.replace('&#39;', "'"));
    expect(svg).toContain('No data');
    expect(svg).not.toMatch(/var\(--/);
    expect(svg.match(/<rect [^>]*height="12"/g)?.length).toBe(scale.classes.length + 1);
  });

  it('draws in every projection', () => {
    for (const id of ['mercator', 'robinson', 'orthographic', 'albers']) {
      const p = projectionById(id);
      if (!p) throw new Error(id);
      const map = renderChoropleth({ shapes: WORLD_COUNTRIES, projection: p, values: joined.values, scale, hideAntarctica: true, graticule: true });
      expect(map.countries.length, id).toBeGreaterThan(50);
    }
  });
});
