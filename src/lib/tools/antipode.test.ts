import { describe, it, expect } from 'vitest';
import { geoArea } from 'd3-geo';
import {
  GLOBE_SIZE,
  OVERLAY_HEIGHT,
  OVERLAY_WIDTH,
  antipodalGeometry,
  antipodeOf,
  countryAt,
  describeSide,
  exportOverlaySvg,
  globePoint,
  globeXY,
  rotateGlobe,
  zoomOverlayAt,
  landOf,
  oceanAt,
  overlayPoint,
  overlayXY,
  renderGlobe,
  renderOverlay,
} from './antipode';
import { WORLD_COUNTRIES } from './data/worldCountries110m';
import { sphericalDistance } from './geodesy';

const MADRID = { lat: 40.42, lon: -3.7 };
const SHANGHAI = { lat: 31.23, lon: 121.47 };
const LONDON = { lat: 51.51, lon: -0.13 };

describe('antipodeOf', () => {
  it('flips the latitude and turns the longitude half way', () => {
    const a = antipodeOf(MADRID);
    expect(a.lat).toBeCloseTo(-40.42);
    expect(a.lon).toBeCloseTo(176.3);
    expect(antipodeOf({ lat: 0, lon: 0 })).toMatchObject({ lat: 0 });
    expect(Math.abs(antipodeOf({ lat: 0, lon: 0 }).lon)).toBe(180);
    expect(antipodeOf({ lat: 90, lon: 10 }).lat).toBe(-90);
  });

  it('is its own inverse and half a great circle away', () => {
    for (const p of [MADRID, SHANGHAI, LONDON]) {
      const back = antipodeOf(antipodeOf(p));
      expect(back.lat).toBeCloseTo(p.lat);
      expect(back.lon).toBeCloseTo(p.lon);
      expect(sphericalDistance(p, antipodeOf(p)) / 1000).toBeCloseTo(20015, 0);
    }
  });
});

describe('what is on the other side', () => {
  it('finds the famous land pairs', () => {
    expect(countryAt(antipodeOf(MADRID), WORLD_COUNTRIES)).toBe('New Zealand');
    expect(countryAt(antipodeOf(SHANGHAI), WORLD_COUNTRIES)).toBe('Argentina');
  });

  it('names the ocean and the nearest land at sea', () => {
    const side = describeSide(antipodeOf(LONDON), WORLD_COUNTRIES);
    expect(side.country).toBeNull();
    expect(side.ocean).toBe('Pacific Ocean');
    expect(side.land?.country).toBe('New Zealand');
    expect(side.land?.distance).toBeLessThan(1_500_000);
  });

  it('describes land without an ocean', () => {
    expect(describeSide(MADRID, WORLD_COUNTRIES)).toEqual({ country: 'Spain', ocean: null, land: null });
  });

  it.each([
    [{ lat: 30, lon: -40 }, 'Atlantic Ocean'],
    [{ lat: -30, lon: -20 }, 'Atlantic Ocean'],
    [{ lat: 25, lon: -90 }, 'Atlantic Ocean'],
    [{ lat: 10, lon: -95 }, 'Pacific Ocean'],
    [{ lat: -30, lon: -120 }, 'Pacific Ocean'],
    [{ lat: 30, lon: 160 }, 'Pacific Ocean'],
    [{ lat: -20, lon: 80 }, 'Indian Ocean'],
    [{ lat: -40, lon: 130 }, 'Indian Ocean'],
    [{ lat: 80, lon: 0 }, 'Arctic Ocean'],
    [{ lat: -65, lon: 0 }, 'Southern Ocean'],
  ])('%o is in the %s', (point, ocean) => expect(oceanAt(point)).toBe(ocean));
});

describe('drawings', () => {
  const land = landOf(WORLD_COUNTRIES);

  it('keeps the area of the land when moving it to the antipodes (winding is right)', () => {
    expect(geoArea(antipodalGeometry(land))).toBeCloseTo(geoArea(land), 6);
  });

  it('renders the overlay and a globe', () => {
    const overlay = renderOverlay(land);
    expect(overlay.land.length).toBeGreaterThan(1000);
    expect(overlay.antipodes.length).toBeGreaterThan(1000);
    expect(overlay.antipodes).not.toContain('NaN');
    const globe = renderGlobe(MADRID, land);
    expect(globe.land).not.toContain('NaN');
    expect(globe.sphere).toContain('M');
  });

  it('maps between points and drawing coordinates', () => {
    expect(overlayXY({ lat: 90, lon: -180 })).toEqual([0, 0]);
    expect(overlayPoint(OVERLAY_WIDTH / 2, OVERLAY_HEIGHT / 2)).toEqual({ lat: 0, lon: 0 });
    expect(overlayPoint(-1, 0)).toBeNull();
    const centre = globePoint(MADRID, GLOBE_SIZE / 2, GLOBE_SIZE / 2);
    expect(centre?.lat).toBeCloseTo(MADRID.lat, 5);
    expect(centre?.lon).toBeCloseTo(MADRID.lon, 5);
    expect(globePoint(MADRID, 0, 0)).toBeNull();
  });

  it('exports an SVG with escaped names', () => {
    const svg = exportOverlaySvg(renderOverlay(land), { ...MADRID, name: 'A <b> & c' }, { ...antipodeOf(MADRID), name: 'Antípoda' });
    expect(svg).toContain('A &lt;b&gt; &amp; c');
    expect(svg).toContain('Antípoda');
    expect(svg.startsWith('<svg')).toBe(true);
  });
});

describe('zoom and pan', () => {
  const centre = { lat: 10, lon: 20 };

  it('turns a globe with a drag, less per pixel when zoomed', () => {
    const turned = rotateGlobe(centre, 50, 0);
    expect(turned.lon).toBeLessThan(centre.lon);
    expect(turned.lat).toBe(10);
    expect(centre.lon - rotateGlobe(centre, 50, 0, 2).lon).toBeCloseTo((centre.lon - turned.lon) / 2);
    expect(rotateGlobe(centre, 0, 10_000).lat).toBe(90);
    expect(rotateGlobe({ lat: 0, lon: -179 }, 20, 0).lon).toBeGreaterThan(170);
  });

  it('places points on a turned, zoomed globe and hides the far side', () => {
    const point = { lat: 12, lon: 25 };
    const xy = globeXY(centre, point, 3);
    if (!xy) throw new Error('expected a visible point');
    expect(globePoint(centre, xy[0], xy[1], 3)?.lon).toBeCloseTo(25, 4);
    expect(globeXY(centre, antipodeOf(point))).toBeNull();
  });

  it('zooms the world map about the pointer and stays on the map', () => {
    const zoomed = zoomOverlayAt({ zoom: 1, cx: 480, cy: 240 }, 2, 240, 120);
    expect(zoomed).toEqual({ zoom: 2, cx: 360, cy: 180 });
    expect(zoomOverlayAt(zoomed, 0.001, 0, 0)).toEqual({ zoom: 1, cx: 480, cy: 240 });
    expect(zoomOverlayAt(zoomed, 1000, 0, 0).zoom).toBe(16);
  });
});
