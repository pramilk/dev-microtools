import { describe, it, expect } from 'vitest';
import { sphericalDistance } from './geodesy';
import { moonAt, moonDay, moonLitPath, phaseName } from './moon';
import { antipodeOf } from './antipode';
import { dayBounds, subsolarPoint, sunDay, type DayBounds } from './solar';

const degreesApart = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => (sphericalDistance(a, b) / 6_371_008.8) * (180 / Math.PI);

const bounds = (date: string, zone: string): DayBounds => {
  const b = dayBounds(date, zone);
  if (!b) throw new Error('bad date');
  return b;
};
const LONDON = { lat: 51.51, lon: -0.13 };

describe('moonAt', () => {
  // Eclipses pin the position down: at a solar eclipse the Moon is in front of the Sun.
  it('lines up with the Sun at the solar eclipse of 8 April 2024', () => {
    const t = Date.UTC(2024, 3, 8, 18, 18);
    expect(degreesApart(moonAt(t).sublunar, subsolarPoint(t))).toBeLessThan(1);
    expect(moonAt(t).illumination).toBeLessThan(0.002);
    expect(phaseName(moonAt(t).phaseAngle)).toBe('New moon');
  });

  it('sits opposite the Sun at the lunar eclipse of 14 March 2025', () => {
    const t = Date.UTC(2025, 2, 14, 6, 59);
    expect(degreesApart(moonAt(t).sublunar, antipodeOf(subsolarPoint(t)))).toBeLessThan(1);
    expect(moonAt(t).illumination).toBeGreaterThan(0.998);
    expect(phaseName(moonAt(t).phaseAngle)).toBe('Full moon');
  });

  it('gives the published quarters of April 2024', () => {
    // First quarter 15 April 19:13 UTC; last quarter 1 May 11:27 UTC.
    expect(moonAt(Date.UTC(2024, 3, 15, 19, 13)).phaseAngle).toBeCloseTo(90, 0);
    expect(moonAt(Date.UTC(2024, 4, 1, 11, 27)).phaseAngle).toBeCloseTo(270, 0);
  });

  it('stays at a believable distance', () => {
    for (let day = 0; day < 60; day += 1) {
      const { distance } = moonAt(Date.UTC(2026, 0, 1) + day * 86_400_000);
      expect(distance).toBeGreaterThan(355_000);
      expect(distance).toBeLessThan(407_000);
    }
  });
});

describe('moonDay', () => {
  it('rises near sunset and sets near sunrise at full moon', () => {
    const day = bounds('2025-03-14', 'Europe/London');
    const moon = moonDay(day, LONDON);
    const sun = sunDay(day, LONDON);
    expect(Math.abs((moon.rise ?? 0) - (sun.sunset ?? 0))).toBeLessThan(90 * 60_000);
    expect(Math.abs((moon.set ?? 0) - (sun.sunrise ?? 0))).toBeLessThan(90 * 60_000);
  });

  it('has a day with no moonrise about once a month', () => {
    let missing = 0;
    for (let day = 1; day <= 30; day += 1) {
      if (moonDay(bounds(`2026-06-${String(day).padStart(2, '0')}`, 'Europe/London'), LONDON).rise === null) missing += 1;
    }
    expect(missing).toBeGreaterThanOrEqual(1);
    expect(missing).toBeLessThanOrEqual(2);
  });

  it('can stay up or down all day near the pole', () => {
    const states = new Set<string>();
    for (let day = 1; day <= 28; day += 1) states.add(moonDay(bounds(`2026-02-${String(day).padStart(2, '0')}`, 'UTC'), { lat: 89, lon: 0 }).state);
    expect(states).toContain('up-all-day');
    expect(states).toContain('down-all-day');
  });
});

describe('drawing the phase', () => {
  it('names every part of the cycle', () => {
    expect([0, 45, 90, 135, 180, 225, 270, 315, 360, -90].map(phaseName)).toEqual([
      'New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent', 'New moon', 'Last quarter',
    ]);
  });

  it('lights the right side while waxing and the left while waning', () => {
    expect(moonLitPath(0, 0, 10, { illumination: 0, phaseAngle: 0 })).toBe('');
    expect(moonLitPath(0, 0, 10, { illumination: 0.25, phaseAngle: 60 })).toBe('M0 -10A10 10 0 0 1 0 10A5 10 0 0 0 0 -10Z');
    expect(moonLitPath(0, 0, 10, { illumination: 0.75, phaseAngle: 120 })).toBe('M0 -10A10 10 0 0 1 0 10A5 10 0 0 1 0 -10Z');
    expect(moonLitPath(0, 0, 10, { illumination: 0.25, phaseAngle: 300 })).toBe('M0 -10A10 10 0 0 0 0 10A5 10 0 0 1 0 -10Z');
  });
});
