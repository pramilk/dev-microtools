import { describe, it, expect } from 'vitest';
import { eclipsesAt, listLunarEclipses, localLunarEclipse, moonAltitude, moonUpGrid, nextTotalLunar, shadowView, sublunarPoint, subsolarPoint, visibilityGrid } from './lunarEclipse';

const list = listLunarEclipses(2024, 2027);
const byId = (id: string) => {
  const found = list.find((e) => e.id === id);
  if (!found) throw new Error(`no eclipse ${id}`);
  return found;
};
const NEW_YORK = { lat: 40.71, lon: -74.01 };
const TOKYO = { lat: 35.68, lon: 139.69 };
const LONDON = { lat: 51.51, lon: -0.13 };
const utc = (ms: number) => new Date(ms).toISOString().slice(11, 16);
const minutes = (ms: number) => ms / 60_000;

describe('listLunarEclipses', () => {
  it('matches the published kinds and dates', () => {
    expect(byId('2025-03-14').kind).toBe('total');
    expect(byId('2025-09-07').kind).toBe('total');
    expect(byId('2024-09-18').kind).toBe('partial');
    expect(byId('2024-03-25').kind).toBe('penumbral');
  });

  it('gives the 14 March 2025 times to within a few minutes', () => {
    const e = byId('2025-03-14');
    expect(utc(e.peak)).toMatch(/^06:5|^07:00/);
    expect(minutes((e.total?.end ?? 0) - (e.total?.start ?? 0))).toBeCloseTo(65, -1);
    expect(minutes(e.penumbral.end - e.penumbral.start)).toBeGreaterThan(minutes((e.partial?.end ?? 0) - (e.partial?.start ?? 0)));
    expect(byId('2024-03-25').partial).toBeNull();
    expect(byId('2024-03-25').total).toBeNull();
  });

  it('is empty for a range with no years', () => {
    expect(listLunarEclipses(2030, 2029)).toHaveLength(0);
  });
});

describe('what a place sees', () => {
  const march = byId('2025-03-14');

  it('shows New York all of it and Tokyo little or none', () => {
    const ny = localLunarEclipse(march, NEW_YORK);
    expect(ny?.seen).toBe('whole');
    expect(ny?.deepest).toBe('total');
    expect(ny?.contacts.map((c) => c.label)).toContain('Totality starts');
    expect(localLunarEclipse(march, TOKYO)?.deepest).not.toBe('total');
    expect(moonAltitude(march.peak, NEW_YORK)).toBeGreaterThan(20);
  });

  it('puts the overhead Moon where its height is greatest', () => {
    expect(moonAltitude(march.peak, sublunarPoint(march.peak))).toBeGreaterThan(89);
  });

  it('has the Sun overhead opposite the Moon at a lunar eclipse', () => {
    const moon = sublunarPoint(march.peak);
    const sun = subsolarPoint(march.peak);
    expect(sun.lat).toBeCloseTo(-moon.lat, 0);
    expect(Math.abs(sun.lon - moon.lon)).toBeCloseTo(180, -1);
  });

  it('shades about half the world at one instant, and more for part of the eclipse', () => {
    const now = moonUpGrid(march.peak, 6).values;
    const share = now.filter((v) => v === 1).length / now.length;
    expect(share).toBeGreaterThan(0.4);
    expect(share).toBeLessThan(0.6);
    const whole = visibilityGrid(march, 6).values;
    expect(whole.filter((v) => v > 0).length).toBeGreaterThan(whole.filter((v) => v === 1).length);
    expect(whole.every((v) => v >= 0 && v <= 1)).toBe(true);
  });

  it('finds the next total eclipse, or none past the last year', () => {
    const next = nextTotalLunar(NEW_YORK, Date.UTC(2025, 0, 1), 2100);
    expect(next?.id).toBe('2025-03-14');
    expect(nextTotalLunar(NEW_YORK, Date.UTC(2025, 0, 1), 2024)).toBeNull();
  });
});

describe('shadowView', () => {
  const march = byId('2025-03-14');
  const distance = (ms: number) => Math.hypot(shadowView(ms).x, shadowView(ms).y);

  it('puts the Moon inside the dark shadow during totality and on its edge at the start and end', () => {
    const view = shadowView(march.peak);
    expect(distance(march.peak) + 1).toBeLessThan(view.umbra);
    expect(view.penumbra).toBeGreaterThan(view.umbra);
    for (const ms of [march.total?.start ?? 0, march.total?.end ?? 0]) expect(distance(ms) + 1).toBeCloseTo(shadowView(ms).umbra, 1);
    for (const ms of [march.partial?.start ?? 0, march.partial?.end ?? 0]) expect(distance(ms) - 1).toBeCloseTo(shadowView(ms).umbra, 1);
  });
});

describe('eclipsesAt', () => {
  const now = Date.UTC(2026, 10, 28);
  const range = { past: 5, next: 10, fromYear: 1950, untilYear: 2100 };

  it('lists past and coming eclipses of both kinds in date order', () => {
    const { past, next } = eclipsesAt(LONDON, now, range);
    expect(past).toHaveLength(5);
    expect(next).toHaveLength(10);
    for (const items of [past, next]) expect(items.map((e) => e.ms)).toEqual(items.map((e) => e.ms).sort((a, b) => a - b));
    expect(past.every((e) => e.ms < now)).toBe(true);
    expect(next.every((e) => e.ms > now)).toBe(true);
    expect(new Set(next.map((e) => e.type))).toEqual(new Set(['solar', 'lunar']));
    // The solar eclipse of 12 August 2026 was deep over London.
    expect(past.some((e) => e.type === 'solar' && new Date(e.ms).toISOString().startsWith('2026-08-12'))).toBe(true);
  });

  it('stays within the years given', () => {
    const { next } = eclipsesAt(LONDON, now, { ...range, untilYear: 2027 });
    expect(next.every((e) => new Date(e.ms).getUTCFullYear() <= 2027)).toBe(true);
    expect(eclipsesAt(LONDON, now, { ...range, past: 0 }).past).toHaveLength(0);
  });
});
