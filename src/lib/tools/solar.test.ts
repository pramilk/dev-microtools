import { describe, it, expect } from 'vitest';
import { dayBounds, phaseOf, subsolarPoint, sunAngle, sunDay, sunPosition, type DayBounds } from './solar';
import { wallTimeAt } from './timeZone';

const bounds = (date: string, zone: string): DayBounds => {
  const b = dayBounds(date, zone);
  if (!b) throw new Error(`bad date ${date}`);
  return b;
};

/** Minutes after local midnight. */
const minutes = (ms: number | null, zone: string): number => {
  if (ms === null) throw new Error('no such event');
  const w = wallTimeAt(ms, zone);
  return w.hour * 60 + w.minute + w.second / 60;
};

const hm = (h: number, m: number) => h * 60 + m;

const LONDON = { lat: 51.5074, lon: -0.1278 };
const NEW_YORK = { lat: 40.7128, lon: -74.006 };
const SYDNEY = { lat: -33.8688, lon: 151.2093 };
const TROMSO = { lat: 69.6492, lon: 18.9553 };

describe('sunPosition', () => {
  it('has the declination of the solstices and equinox', () => {
    expect(sunPosition(Date.UTC(2024, 5, 20, 20, 51)).declination).toBeCloseTo(23.44, 1);
    expect(sunPosition(Date.UTC(2024, 11, 21, 9, 21)).declination).toBeCloseTo(-23.44, 1);
    expect(Math.abs(sunPosition(Date.UTC(2024, 2, 20, 3, 6)).declination)).toBeLessThan(0.02);
  });

  it('has the equation of time extremes', () => {
    expect(sunPosition(Date.UTC(2024, 10, 3, 12)).equationOfTime).toBeCloseTo(16.4, 0);
    expect(sunPosition(Date.UTC(2024, 1, 11, 12)).equationOfTime).toBeCloseTo(-14.2, 0);
  });
});

describe('subsolarPoint and sunAngle', () => {
  it('puts the Sun overhead at the subsolar point', () => {
    const t = Date.UTC(2024, 3, 10, 15, 30);
    const p = subsolarPoint(t);
    expect(sunAngle(t, p).elevation).toBeCloseTo(90, 3);
    // 15:30 UTC: the Sun is overhead about 52° west.
    expect(p.lon).toBeGreaterThan(-54);
    expect(p.lon).toBeLessThan(-51);
  });

  it('rises in the east and sets in the west', () => {
    const morning = sunAngle(Date.UTC(2024, 2, 20, 7), LONDON);
    const evening = sunAngle(Date.UTC(2024, 2, 20, 17), LONDON);
    expect(morning.azimuth).toBeGreaterThan(80);
    expect(morning.azimuth).toBeLessThan(120);
    expect(evening.azimuth).toBeGreaterThan(240);
    expect(evening.azimuth).toBeLessThan(280);
  });
});

describe('sunDay', () => {
  // Reference times as published by timeanddate.com / NOAA, to the minute.
  it.each([
    ['London summer solstice', '2024-06-21', 'Europe/London', LONDON, hm(4, 43), hm(21, 21)],
    ['London winter solstice', '2024-12-21', 'Europe/London', LONDON, hm(8, 4), hm(15, 54)],
    ['New York winter', '2024-12-21', 'America/New_York', NEW_YORK, hm(7, 17), hm(16, 32)],
    ['Sydney June', '2024-06-21', 'Australia/Sydney', SYDNEY, hm(7, 0), hm(16, 54)],
  ])('%s', (_name, date, zone, place, rise, set) => {
    const day = sunDay(bounds(date, zone), place);
    expect(Math.abs(minutes(day.sunrise, zone) - rise)).toBeLessThanOrEqual(2);
    expect(Math.abs(minutes(day.sunset, zone) - set)).toBeLessThanOrEqual(2);
    expect(day.state).toBe('normal');
    expect(day.daylightMinutes).toBeCloseTo(set - rise, -1);
  });

  it('gives solar noon and its height', () => {
    const day = sunDay(bounds('2024-06-21', 'Europe/London'), LONDON);
    expect(Math.abs(minutes(day.noon, 'Europe/London') - hm(13, 2))).toBeLessThanOrEqual(2);
    expect(day.noonElevation).toBeCloseTo(90 - 51.51 + 23.44, 1);
  });

  it('orders the twilights', () => {
    const day = sunDay(bounds('2024-03-20', 'Europe/London'), LONDON);
    const order = [day.astronomical.up, day.nautical.up, day.civil.up, day.sunrise, day.noon, day.sunset, day.civil.down, day.nautical.down, day.astronomical.down];
    const times = order.map((t) => minutes(t, 'Europe/London'));
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it('has no astronomical darkness in a London June', () => {
    const day = sunDay(bounds('2024-06-21', 'Europe/London'), LONDON);
    expect(day.astronomical.up).toBeNull();
    expect(day.astronomical.down).toBeNull();
  });

  it('handles the midnight sun and the polar night', () => {
    const summer = sunDay(bounds('2024-06-21', 'Europe/Oslo'), TROMSO);
    expect(summer).toMatchObject({ state: 'up-all-day', sunrise: null, sunset: null, daylightMinutes: 1440 });
    const winter = sunDay(bounds('2024-12-21', 'Europe/Oslo'), TROMSO);
    expect(winter).toMatchObject({ state: 'down-all-day', sunrise: null, sunset: null, daylightMinutes: 0 });
    // The polar night at Tromsø still has civil twilight around noon.
    expect(winter.civil.up).not.toBeNull();
  });

  it('works at the poles themselves', () => {
    const north = sunDay(bounds('2024-06-21', 'UTC'), { lat: 90, lon: 0 });
    expect(north.state).toBe('up-all-day');
    expect(sunDay(bounds('2024-06-21', 'UTC'), { lat: -90, lon: 0 }).state).toBe('down-all-day');
  });
});

describe('dayBounds', () => {
  it('is 23 or 25 hours on clock-change days', () => {
    const spring = bounds('2024-03-31', 'Europe/London');
    const autumn = bounds('2024-10-27', 'Europe/London');
    expect((spring.end - spring.start) / 3_600_000).toBe(23);
    expect((autumn.end - autumn.start) / 3_600_000).toBe(25);
  });

  it('rejects dates that do not exist', () => {
    expect(dayBounds('2023-02-29', 'UTC')).toBeNull();
    expect(dayBounds('2024-13-01', 'UTC')).toBeNull();
    expect(dayBounds('', 'UTC')).toBeNull();
    expect(dayBounds('0001-01-01', 'UTC')).toBeNull();
    expect(dayBounds('ünïcode', 'UTC')).toBeNull();
  });
});

describe('phaseOf', () => {
  it('names each band of the sky', () => {
    expect([30, -3, -9, -15, -40].map(phaseOf)).toEqual(['Daylight', 'Civil twilight', 'Nautical twilight', 'Astronomical twilight', 'Night']);
  });
});
