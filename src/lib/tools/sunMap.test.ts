import { describe, it, expect } from 'vitest';
import { landOf } from './antipode';
import { WORLD_COUNTRIES } from './data/worldCountries110m';
import { dayBounds, subsolarPoint, type DayBounds } from './solar';
import {
  CHART,
  EQUATOR_Y,
  SKY_SIZE,
  SUN_MAP_HEIGHT,
  SUN_MAP_WIDTH,
  chartX,
  chartY,
  clockTime,
  dateIn,
  elevationPath,
  exportSunMapSvg,
  formatDuration,
  nightShades,
  renderSunMapBase,
  skyPath,
  skyXY,
  sunRays,
  sunMapPoint,
  sunMapXY,
  sunSeries,
  zonedTime,
  zoneName,
} from './sunMap';

const bounds = (date: string, zone: string): DayBounds => {
  const b = dayBounds(date, zone);
  if (!b) throw new Error('bad date');
  return b;
};
const LONDON = { lat: 51.5, lon: -0.13 };
const NOON_UTC = Date.UTC(2024, 5, 21, 12);

describe('map', () => {
  it('maps points both ways', () => {
    expect(sunMapXY({ lat: 90, lon: -180 })).toEqual([0, 0]);
    expect(sunMapPoint(SUN_MAP_WIDTH / 2, SUN_MAP_HEIGHT / 2)).toEqual({ lat: 0, lon: 0 });
    expect(sunMapPoint(0, SUN_MAP_HEIGHT + 1)).toBeNull();
  });

  it('draws four nested night shades', () => {
    const shades = nightShades(NOON_UTC);
    expect(shades).toHaveLength(4);
    for (const d of shades) {
      expect(d.length).toBeGreaterThan(100);
      expect(d).not.toContain('NaN');
    }
    expect(subsolarPoint(NOON_UTC).lat).toBeGreaterThan(23);
  });

  it('renders land and exports a standalone SVG', () => {
    const base = renderSunMapBase(landOf(WORLD_COUNTRIES));
    expect(base.land).not.toContain('NaN');
    const svg = exportSunMapSvg(base, NOON_UTC, LONDON, 'London <noon>');
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('London &lt;noon&gt;');
    expect(svg).not.toContain('var(');
    // The download has the equator and the same Sun symbol as the screen.
    expect(svg).toContain('>Equator</text>');
    expect(svg).toContain('url(#glow)');
    expect(EQUATOR_Y).toBe(sunMapXY({ lat: 0, lon: 0 })[1]);
    expect(sunRays(100, 100).match(/M/g)).toHaveLength(12);
  });
});

describe('charts', () => {
  const day = bounds('2024-06-21', 'Europe/London');
  const samples = sunSeries(day, LONDON);

  it('samples the whole day', () => {
    expect(samples).toHaveLength(145);
    expect(samples[0]?.ms).toBe(day.start);
    expect(samples[samples.length - 1]?.ms).toBe(day.end);
  });

  it('places the series inside the plot', () => {
    expect(chartX(day.start, day)).toBe(CHART.left);
    expect(chartX(day.end, day)).toBe(CHART.width - CHART.right);
    expect(chartY(90)).toBe(CHART.top);
    expect(chartY(-90)).toBe(CHART.height - CHART.bottom);
    expect(elevationPath(samples, day).startsWith('M')).toBe(true);
    expect(elevationPath([], day)).toBe('');
  });

  it('draws the sky path only while the Sun is up', () => {
    expect(skyPath(samples).match(/M/g)).toHaveLength(1);
    expect(skyPath(sunSeries(bounds('2024-12-21', 'Europe/Oslo'), { lat: 69.65, lon: 18.96 }))).toBe('');
    // Zenith in the middle, northern horizon at the top.
    expect(skyXY({ azimuth: 0, elevation: 90 })).toEqual([SKY_SIZE / 2, SKY_SIZE / 2]);
    expect(skyXY({ azimuth: 0, elevation: 0 })[1]).toBeLessThan(SKY_SIZE / 2);
    expect(skyXY({ azimuth: 90, elevation: 0 })[0]).toBeGreaterThan(SKY_SIZE / 2);
  });
});

describe('formatting', () => {
  it('shows clock times in the zone', () => {
    expect(clockTime(NOON_UTC, 'Europe/London')).toBe('13:00');
    expect(clockTime(NOON_UTC + 29_000, 'UTC')).toBe('12:00');
    expect(clockTime(NOON_UTC + 31_000, 'Asia/Kathmandu')).toBe('17:46');
    expect(clockTime(null, 'UTC')).toBe('—');
    expect(dateIn(Date.UTC(2024, 0, 1, 23), 'Pacific/Auckland')).toBe('2024-01-02');
    expect(formatDuration(998)).toBe('16 h 38 min');
    expect(zonedTime(NOON_UTC, 'Europe/Paris')).toBe('14:00 Paris time (UTC+2)');
    expect(zonedTime(NOON_UTC, 'America/Argentina/Buenos_Aires')).toBe('09:00 Buenos Aires time (UTC-3)');
    expect(zoneName('Etc/GMT+8')).toBe('local time');
    expect(zoneName('UTC')).toBe('local time');
    expect(formatDuration(0)).toBe('0 h 00 min');
  });
});
