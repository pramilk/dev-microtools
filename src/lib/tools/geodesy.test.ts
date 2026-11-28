import { describe, it, expect } from 'vitest';
import {
  WGS84,
  greatCircleMidpoint,
  interpolateGreatCircle,
  interpolateRhumb,
  rhumbLine,
  sphericalBearing,
  sphericalDistance,
  splitAtAntimeridian,
  vincentyDirect,
  vincentyInverse,
  wrapLongitude,
} from './geodesy';

const dms = (d: number, m: number, s: number) => Math.sign(d || 1) * (Math.abs(d) + m / 60 + s / 3600);

// Vincenty's own test line, Flinders Peak → Buninyong (Geoscience Australia, GRS80, whose
// flattening differs from WGS 84 by far less than the millimetre tolerance used here).
const FLINDERS = { lat: -dms(37, 57, 3.7203), lon: dms(144, 25, 29.5244) };
const BUNINYONG = { lat: -dms(37, 39, 10.1561), lon: dms(143, 55, 35.3839) };

describe('vincentyInverse', () => {
  it('matches the published Flinders Peak → Buninyong distance and azimuths', () => {
    const g = vincentyInverse(FLINDERS, BUNINYONG);
    if (!g) throw new Error('did not converge');
    expect(g.distance).toBeCloseTo(54972.271, 2);
    expect(g.initialBearing).toBeCloseTo(dms(306, 52, 5.37), 4);
    // Published reverse azimuth 127°10′25.07″; the final (forward) bearing is that minus 180°.
    expect(g.finalBearing).toBeCloseTo(dms(127, 10, 25.07) + 180, 4);
  });

  it('gives a quarter of the equator and a quarter meridian exactly', () => {
    expect(vincentyInverse({ lat: 0, lon: 0 }, { lat: 0, lon: 90 })?.distance).toBeCloseTo((WGS84.a * Math.PI) / 2, 3);
    // The WGS 84 quarter meridian is 10 001 965.729 m.
    expect(vincentyInverse({ lat: 0, lon: 0 }, { lat: 90, lon: 0 })?.distance).toBeCloseTo(10_001_965.729, 2);
  });

  it('returns zero (and undefined bearings) for the same point, and null for exact antipodes', () => {
    const same = vincentyInverse({ lat: 10, lon: 20 }, { lat: 10, lon: 20 });
    expect(same?.distance).toBe(0);
    expect(same?.initialBearing).toBeNaN();
    expect(vincentyInverse({ lat: 0, lon: 0 }, { lat: 0, lon: 180 })).toBeNull();
  });

  it('crosses the antimeridian the short way', () => {
    const g = vincentyInverse({ lat: 0, lon: 179 }, { lat: 0, lon: -179 });
    expect(g?.distance).toBeCloseTo((WGS84.a * Math.PI * 2) / 180, 3);
    expect(g?.initialBearing).toBeCloseTo(90, 6);
  });
});

describe('vincentyDirect', () => {
  it('lands on Buninyong from Flinders Peak with the published azimuth and distance', () => {
    const d = vincentyDirect(FLINDERS, dms(306, 52, 5.37), 54972.271);
    expect(d.lat).toBeCloseTo(BUNINYONG.lat, 6);
    expect(d.lon).toBeCloseTo(BUNINYONG.lon, 6);
  });

  it('is the inverse of vincentyInverse, including across the antimeridian', () => {
    const start = { lat: 21.3, lon: 179.5 };
    const end = vincentyDirect(start, 75, 1_500_000);
    expect(end.lon).toBeLessThan(0);
    const back = vincentyInverse(start, end);
    expect(back?.distance).toBeCloseTo(1_500_000, 3);
    expect(back?.initialBearing).toBeCloseTo(75, 6);
    expect(back?.finalBearing).toBeCloseTo(end.finalBearing, 6);
  });

  it('wraps longitudes into −180…180', () => {
    expect(wrapLongitude(190)).toBe(-170);
    expect(wrapLongitude(-190)).toBe(170);
    expect(wrapLongitude(180)).toBe(180);
    expect(wrapLongitude(540)).toBe(180);
  });
});

// Chris Veness's published examples (movable-type.co.uk), on a sphere of radius 6371 km.
const LANDS_END = { lat: dms(50, 3, 59), lon: -dms(5, 42, 53) };
const JOHN_O_GROATS = { lat: dms(58, 38, 38), lon: -dms(3, 4, 12) };

describe('spherical formulas', () => {
  it("match Land's End → John o' Groats: 968.9 km, bearing 009°07′11″, midpoint 54°21′44″N 004°31′50″W", () => {
    expect(sphericalDistance(LANDS_END, JOHN_O_GROATS) / 1000).toBeCloseTo(968.9, 1);
    expect(sphericalBearing(LANDS_END, JOHN_O_GROATS)).toBeCloseTo(dms(9, 7, 11), 3);
    const mid = greatCircleMidpoint(LANDS_END, JOHN_O_GROATS);
    expect(mid.lat).toBeCloseTo(dms(54, 21, 44), 3);
    expect(mid.lon).toBeCloseTo(-dms(4, 31, 50), 3);
  });

  it('match the rhumb example: 5198 km on a constant 260°07′38″', () => {
    const r = rhumbLine({ lat: dms(50, 21, 59), lon: -dms(4, 8, 2) }, { lat: dms(42, 21, 4), lon: -dms(71, 2, 27) });
    expect(r.distance / 1000).toBeCloseTo(5198, 0);
    expect(r.bearing).toBeCloseTo(dms(260, 7, 38), 2);
  });

  it('a rhumb along a parallel or meridian has the obvious bearing and length', () => {
    const equator = rhumbLine({ lat: 0, lon: 0 }, { lat: 0, lon: 90 });
    expect(equator.bearing).toBeCloseTo(90, 9);
    expect(equator.distance).toBeCloseTo((6_371_008.8 * Math.PI) / 2, 3);
    expect(rhumbLine({ lat: 10, lon: 5 }, { lat: -10, lon: 5 }).bearing).toBeCloseTo(180, 9);
    // Across the antimeridian it goes east, not 340° west.
    expect(rhumbLine({ lat: 0, lon: 170 }, { lat: 0, lon: -170 }).bearing).toBeCloseTo(90, 9);
  });

  it('is never shorter than the great circle', () => {
    const london = { lat: 51.47, lon: -0.4543 };
    const newYork = { lat: 40.6413, lon: -73.7781 };
    expect(rhumbLine(london, newYork).distance).toBeGreaterThan(sphericalDistance(london, newYork));
  });
});

describe('interpolation', () => {
  it('walks the great circle with exact endpoints, through the midpoint', () => {
    const line = interpolateGreatCircle(LANDS_END, JOHN_O_GROATS, 4);
    expect(line).toHaveLength(5);
    expect(line[0]).toEqual(LANDS_END);
    expect(line[4]).toEqual(JOHN_O_GROATS);
    const mid = greatCircleMidpoint(LANDS_END, JOHN_O_GROATS);
    expect(line[2]?.lat).toBeCloseTo(mid.lat, 9);
  });

  it('routes antipodal points over a pole, and from a pole via the equator', () => {
    const line = interpolateGreatCircle({ lat: 30, lon: 10 }, { lat: -30, lon: -170 }, 8);
    expect(Math.max(...line.map((p) => p.lat))).toBeCloseTo(90, 6);
    const fromPole = interpolateGreatCircle({ lat: 90, lon: 0 }, { lat: -90, lon: 0 }, 8);
    expect(fromPole.some((p) => Math.abs(p.lat) < 1e-6)).toBe(true);
    expect(fromPole[fromPole.length - 1]).toEqual({ lat: -90, lon: 0 });
  });

  it('walks the rhumb line straight in Mercator, the short way round', () => {
    const line = interpolateRhumb({ lat: 10, lon: 170 }, { lat: 20, lon: -170 }, 4);
    expect(line.map((p) => p.lon)).toEqual([170, 175, 180, 185, 190]);
  });
});

describe('splitAtAntimeridian', () => {
  it('cuts a line crossing ±180 into two pieces that meet at the edges', () => {
    const pieces = splitAtAntimeridian([
      { lat: 0, lon: 170 },
      { lat: 10, lon: -170 },
    ]);
    expect(pieces).toEqual([
      [
        [170, 0],
        [180, 5],
      ],
      [
        [-180, 5],
        [-170, 10],
      ],
    ]);
  });

  it('leaves a line that does not cross alone, and handles unwrapped input', () => {
    expect(splitAtAntimeridian([{ lat: 0, lon: 0 }, { lat: 1, lon: 10 }])).toEqual([[[0, 0], [10, 1]]]);
    expect(splitAtAntimeridian([{ lat: 0, lon: 175 }, { lat: 0, lon: 185 }])).toHaveLength(2);
    expect(splitAtAntimeridian([])).toEqual([]);
  });
});
