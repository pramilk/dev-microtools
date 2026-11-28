import { describe, it, expect } from 'vitest';
import { axisPoint, centralPath, coverageGrid, discView, groundAt, instantGrid, listEclipses, localEclipse, nextCentral, obscuration, sighting, skyAt, type Eclipse } from './eclipse';
import { sphericalDistance } from './geodesy';

const eclipses = listEclipses(2024, 2027);
const eclipse = (id: string): Eclipse => {
  const found = eclipses.find((e) => e.id === id);
  if (!found) throw new Error(`no eclipse ${id}`);
  return found;
};
const DALLAS = { lat: 32.78, lon: -96.8 };
const LONDON = { lat: 51.51, lon: -0.13 };
const LUXOR = { lat: 25.69, lon: 32.64 };
const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => sphericalDistance(a, b) / 1000;

describe('listEclipses', () => {
  // NASA's catalogue for these years.
  it('has the published eclipses with their kinds', () => {
    expect(eclipses.map((e) => [e.id, e.kind])).toEqual([
      ['2024-04-08', 'total'],
      ['2024-10-02', 'annular'],
      ['2025-03-29', 'partial'],
      ['2025-09-21', 'partial'],
      ['2026-02-17', 'annular'],
      ['2026-08-12', 'total'],
      ['2027-02-06', 'annular'],
      ['2027-08-02', 'total'],
    ]);
    expect(eclipse('2025-03-29').greatest).toBeNull();
  });

  it('puts greatest eclipse where and when published', () => {
    const e = eclipse('2024-04-08');
    expect(Math.abs(e.peak - Date.UTC(2024, 3, 8, 18, 17, 20))).toBeLessThan(120_000);
    expect(e.greatest).not.toBeNull();
    expect(km(e.greatest ?? DALLAS, { lat: 25.29, lon: -104.14 })).toBeLessThan(40);
    expect(listEclipses(2030, 2029)).toEqual([]);
  });
});

describe('central path', () => {
  const path = centralPath(eclipse('2024-04-08'));

  it('passes through greatest eclipse and near Dallas, about 200 km wide', () => {
    const near = (p: { lat: number; lon: number }) => path.reduce((best, q) => Math.min(best, km(p, q.centre)), Infinity);
    expect(near({ lat: 25.29, lon: -104.14 })).toBeLessThan(80);
    expect(near(DALLAS)).toBeLessThan(120);
    const peak = path.reduce((best, p) => (Math.abs(p.ms - eclipse('2024-04-08').peak) < Math.abs(best.ms - eclipse('2024-04-08').peak) ? p : best));
    expect(peak.width).toBeGreaterThan(180);
    expect(peak.width).toBeLessThan(220);
    expect(peak.north.lat).toBeGreaterThanOrEqual(peak.south.lat);
  });

  it('is empty for a partial eclipse', () => {
    expect(centralPath(eclipse('2025-03-29'), 10)).toEqual([]);
    expect(axisPoint(skyAt(Date.UTC(2026, 0, 1)))).toBeNull();
  });
});

describe('coverage', () => {
  it('is total in the path, partial in London and nothing in Sydney', () => {
    const grid = coverageGrid(eclipse('2027-08-02'), 3);
    const at = (lat: number, lon: number) => grid.values[Math.round((90 - lat) / 3) * grid.columns + Math.round((lon + 180) / 3)] ?? -1;
    expect(at(27, 33)).toBeGreaterThan(0.9);
    expect(at(51, 0)).toBeGreaterThan(0.2);
    expect(at(51, 0)).toBeLessThan(0.7);
    expect(at(-33, 150)).toBe(0);
    expect(grid.values).toHaveLength(121 * 61);
  });

  it('shows a smaller area at one instant, and none on an ordinary day', () => {
    const e = eclipse('2024-04-08');
    const now = instantGrid(e.peak, 5);
    const ever = coverageGrid(e, 5);
    const count = (v: number[]) => v.filter((x) => x > 0.01).length;
    expect(count(now.values)).toBeGreaterThan(0);
    expect(count(now.values)).toBeLessThan(count(ever.values));
    expect(count(instantGrid(Date.UTC(2026, 0, 1), 10).values)).toBe(0);
  });

  it('computes the covered area of the disc', () => {
    const base = { sunRadius: 1, moonRadius: 1, sunUp: 1 };
    expect(obscuration({ ...base, separation: 2 })).toBe(0);
    expect(obscuration({ ...base, separation: 0 })).toBe(1);
    expect(obscuration({ ...base, moonRadius: 0.9, separation: 0 })).toBeCloseTo(0.81);
    expect(obscuration({ ...base, separation: 1 })).toBeCloseTo(0.391, 3);
  });
});

describe('from a place', () => {
  it('gives Dallas its totality in 2024', () => {
    const local = localEclipse(eclipse('2024-04-08'), DALLAS);
    expect(local?.kind).toBe('total');
    expect(local?.obscuration).toBeCloseTo(1, 5);
    const seconds = ((local?.centralEnd?.ms ?? 0) - (local?.centralStart?.ms ?? 0)) / 1000;
    expect(seconds).toBeGreaterThan(210);
    expect(seconds).toBeLessThan(250);
    expect(Math.abs((local?.max.ms ?? 0) - Date.UTC(2024, 3, 8, 18, 42, 40))).toBeLessThan(120_000);
  });

  it('gives Luxor over six minutes in 2027 and London nothing of 2024-10-02', () => {
    const local = localEclipse(eclipse('2027-08-02'), LUXOR);
    expect(((local?.centralEnd?.ms ?? 0) - (local?.centralStart?.ms ?? 0)) / 1000).toBeGreaterThan(360);
    expect(localEclipse(eclipse('2024-10-02'), LONDON)).toBeNull();
  });

  it("finds London's next total eclipse in 2090", () => {
    const next = nextCentral(LONDON, Date.UTC(2026, 0, 1));
    expect(next).not.toBeNull();
    expect(new Date(next?.max.ms ?? 0).getUTCFullYear()).toBeGreaterThan(2080);
    expect(nextCentral(LONDON, Date.UTC(2026, 0, 1), 'total', 1)).toBeNull();
  }, 20_000);

  it('draws the Moon over the Sun at maximum', () => {
    const e = eclipse('2024-04-08');
    const local = localEclipse(e, DALLAS);
    const view = discView(local?.max.ms ?? 0, DALLAS);
    expect(Math.hypot(view.x, view.y)).toBeLessThan(0.1);
    expect(view.radius).toBeGreaterThan(1);
    const first = discView(local?.start.ms ?? 0, DALLAS);
    // At first contact the discs just touch, and the Moon comes from the west (the right, facing south).
    expect(Math.hypot(first.x, first.y)).toBeCloseTo(1 + first.radius, 1);
    expect(first.x).toBeGreaterThan(0);
    expect(obscuration(sighting(skyAt(local?.max.ms ?? 0), groundAt(DALLAS)))).toBeCloseTo(1, 5);
  });
});
