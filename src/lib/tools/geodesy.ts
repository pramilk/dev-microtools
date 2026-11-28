import type { LatLon } from './geoCoordinates';
import { normaliseBearing } from './geoCoordinates';

/**
 * Distances and bearings on the Earth. The headline numbers are geodesics on the WGS 84
 * ellipsoid (Vincenty's 1975 formulae, accurate to well under a millimetre), with the spherical
 * great circle and the rhumb line (constant compass bearing) alongside for comparison and for
 * drawing. Pure, no DOM.
 */

export const WGS84 = { a: 6_378_137, f: 1 / 298.257223563 } as const;
/** Mean Earth radius (IUGG), used by the spherical formulas. */
export const MEAN_RADIUS_M = 6_371_008.8;

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const B = WGS84.a * (1 - WGS84.f);

export interface Geodesic {
  /** Metres along the ellipsoid. */
  distance: number;
  /** Bearing at the start, degrees clockwise from true north; NaN for coincident points. */
  initialBearing: number;
  /** Bearing on arrival; NaN for coincident points. */
  finalBearing: number;
}

/**
 * Vincenty's inverse formula: the shortest path between two points on the ellipsoid. Returns
 * null for (nearly) antipodal points, where the iteration does not converge.
 */
export function vincentyInverse(p1: LatLon, p2: LatLon): Geodesic | null {
  const { a, f } = WGS84;
  const L = (p2.lon - p1.lon) * RAD;
  const U1 = Math.atan((1 - f) * Math.tan(p1.lat * RAD));
  const U2 = Math.atan((1 - f) * Math.tan(p2.lat * RAD));
  const sinU1 = Math.sin(U1);
  const cosU1 = Math.cos(U1);
  const sinU2 = Math.sin(U2);
  const cosU2 = Math.cos(U2);

  let lambda = L;
  let sinSigma = 0;
  let cosSigma = 0;
  let sigma = 0;
  let cosSqAlpha = 0;
  let cos2SigmaM = 0;
  let sinLambda = 0;
  let cosLambda = 0;
  let converged = false;
  for (let i = 0; i < 1000; i += 1) {
    sinLambda = Math.sin(lambda);
    cosLambda = Math.cos(lambda);
    const sinSqSigma = (cosU2 * sinLambda) ** 2 + (cosU1 * sinU2 - sinU1 * cosU2 * cosLambda) ** 2;
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
    if (sinSqSigma < 1e-24) {
      // sin σ = 0 means the same point (cos σ = 1) — or exact antipodes (cos σ = −1), which the
      // series cannot handle.
      return cosSigma > 0 ? { distance: 0, initialBearing: Number.NaN, finalBearing: Number.NaN } : null;
    }
    sinSigma = Math.sqrt(sinSqSigma);
    sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma;
    cosSqAlpha = 1 - sinAlpha * sinAlpha;
    // On the equator cos²α = 0 and the term is undefined; it is 0 there.
    cos2SigmaM = cosSqAlpha !== 0 ? cosSigma - (2 * sinU1 * sinU2) / cosSqAlpha : 0;
    const C = (f / 16) * cosSqAlpha * (4 + f * (4 - 3 * cosSqAlpha));
    const previous = lambda;
    lambda = L + (1 - C) * f * sinAlpha * (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
    if (Math.abs(lambda) > Math.PI + 1e-9 && Math.abs(L) <= Math.PI) {
      // λ escaping ±π signals an antipodal case the series cannot handle.
      return null;
    }
    if (Math.abs(lambda - previous) < 1e-12) {
      converged = true;
      break;
    }
  }
  if (!converged) return null;

  const uSq = (cosSqAlpha * (a * a - B * B)) / (B * B);
  const A = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const Bc = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
  const deltaSigma =
    Bc * sinSigma * (cos2SigmaM + (Bc / 4) * (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) - (Bc / 6) * cos2SigmaM * (-3 + 4 * sinSigma * sinSigma) * (-3 + 4 * cos2SigmaM * cos2SigmaM)));
  const distance = B * A * (sigma - deltaSigma);
  const alpha1 = Math.atan2(cosU2 * sinLambda, cosU1 * sinU2 - sinU1 * cosU2 * cosLambda);
  const alpha2 = Math.atan2(cosU1 * sinLambda, -sinU1 * cosU2 + cosU1 * sinU2 * cosLambda);
  return { distance, initialBearing: normaliseBearing(alpha1 * DEG), finalBearing: normaliseBearing(alpha2 * DEG) };
}

export interface Destination extends LatLon {
  finalBearing: number;
}

/** Vincenty's direct formula: where you end up after `distance` metres on `bearing` from `start`. */
export function vincentyDirect(start: LatLon, bearing: number, distance: number): Destination {
  const { a, f } = WGS84;
  const alpha1 = bearing * RAD;
  const sinAlpha1 = Math.sin(alpha1);
  const cosAlpha1 = Math.cos(alpha1);
  const tanU1 = (1 - f) * Math.tan(start.lat * RAD);
  const cosU1 = 1 / Math.sqrt(1 + tanU1 * tanU1);
  const sinU1 = tanU1 * cosU1;
  const sigma1 = Math.atan2(tanU1, cosAlpha1);
  const sinAlpha = cosU1 * sinAlpha1;
  const cosSqAlpha = 1 - sinAlpha * sinAlpha;
  const uSq = (cosSqAlpha * (a * a - B * B)) / (B * B);
  const A = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const Bc = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));

  let sigma = distance / (B * A);
  let cos2SigmaM = 0;
  let sinSigma = 0;
  let cosSigma = 0;
  for (let i = 0; i < 200; i += 1) {
    cos2SigmaM = Math.cos(2 * sigma1 + sigma);
    sinSigma = Math.sin(sigma);
    cosSigma = Math.cos(sigma);
    const deltaSigma =
      Bc * sinSigma * (cos2SigmaM + (Bc / 4) * (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) - (Bc / 6) * cos2SigmaM * (-3 + 4 * sinSigma * sinSigma) * (-3 + 4 * cos2SigmaM * cos2SigmaM)));
    const previous = sigma;
    sigma = distance / (B * A) + deltaSigma;
    if (Math.abs(sigma - previous) < 1e-12) break;
  }
  cos2SigmaM = Math.cos(2 * sigma1 + sigma);
  sinSigma = Math.sin(sigma);
  cosSigma = Math.cos(sigma);

  const x = sinU1 * sinSigma - cosU1 * cosSigma * cosAlpha1;
  const lat = Math.atan2(sinU1 * cosSigma + cosU1 * sinSigma * cosAlpha1, (1 - f) * Math.sqrt(sinAlpha * sinAlpha + x * x));
  const lambda = Math.atan2(sinSigma * sinAlpha1, cosU1 * cosSigma - sinU1 * sinSigma * cosAlpha1);
  const C = (f / 16) * cosSqAlpha * (4 + f * (4 - 3 * cosSqAlpha));
  const L = lambda - (1 - C) * f * sinAlpha * (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
  const lon = wrapLongitude(start.lon + L * DEG);
  const alpha2 = Math.atan2(sinAlpha, -x);
  return { lat: lat * DEG, lon, finalBearing: normaliseBearing(alpha2 * DEG) };
}

export const wrapLongitude = (lon: number): number => {
  const wrapped = ((((lon + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 && lon > 0 ? 180 : wrapped;
};

/** Central angle between two points on a sphere, in radians (haversine). */
function centralAngle(p1: LatLon, p2: LatLon): number {
  const dLat = (p2.lat - p1.lat) * RAD;
  const dLon = (p2.lon - p1.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p1.lat * RAD) * Math.cos(p2.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

/** Great-circle distance on a sphere of mean radius (haversine), in metres. */
export const sphericalDistance = (p1: LatLon, p2: LatLon): number => centralAngle(p1, p2) * MEAN_RADIUS_M;

/** Initial great-circle bearing on a sphere, degrees. */
export function sphericalBearing(p1: LatLon, p2: LatLon): number {
  const phi1 = p1.lat * RAD;
  const phi2 = p2.lat * RAD;
  const dLon = (p2.lon - p1.lon) * RAD;
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return normaliseBearing(Math.atan2(y, x) * DEG);
}

/** Point halfway along the great circle. */
export function greatCircleMidpoint(p1: LatLon, p2: LatLon): LatLon {
  const [point] = interpolateGreatCircle(p1, p2, 2).slice(1, 2);
  return point ?? p1;
}

const toVector = ({ lat, lon }: LatLon): [number, number, number] => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)];
const fromVector = ([x, y, z]: [number, number, number]): LatLon => ({ lat: Math.atan2(z, Math.hypot(x, y)) * DEG, lon: Math.atan2(y, x) * DEG });

/**
 * `segments + 1` points along the great circle from p1 to p2 (spherical linear interpolation).
 * For antipodal points every great circle is shortest; this one goes via the starting meridian.
 */
export function interpolateGreatCircle(p1: LatLon, p2: LatLon, segments: number): LatLon[] {
  const n = Math.max(1, Math.round(segments));
  const delta = centralAngle(p1, p2);
  if (delta < 1e-12) return [p1, p2];
  const v1 = toVector(p1);
  const v2 = toVector(p2);
  const sinDelta = Math.sin(delta);
  if (sinDelta < 1e-9) {
    // Antipodal: go along p1's meridian, via the nearer pole — or via the equator when p1 is
    // itself a pole (going via the pole it stands on would never get anywhere).
    const atPole = Math.abs(p1.lat) > 89.999;
    const via: LatLon = atPole ? { lat: 0, lon: p1.lon } : { lat: p1.lat >= 0 ? 90 : -90, lon: p1.lon };
    const half = Math.ceil(n / 2);
    return [...interpolateGreatCircle(p1, via, half), ...interpolateGreatCircle(via, p2, n - half).slice(1)];
  }
  const out: LatLon[] = [];
  for (let i = 0; i <= n; i += 1) {
    const t = i / n;
    const s1 = Math.sin((1 - t) * delta) / sinDelta;
    const s2 = Math.sin(t * delta) / sinDelta;
    out.push(fromVector([s1 * v1[0] + s2 * v2[0], s1 * v1[1] + s2 * v2[1], s1 * v1[2] + s2 * v2[2]]));
  }
  // Keep exact endpoints (the vector round trip loses a few ulps).
  out[0] = p1;
  out[n] = p2;
  return out;
}

export interface Rhumb {
  /** Metres along the line of constant bearing, on a sphere. */
  distance: number;
  /** The constant compass bearing, degrees. */
  bearing: number;
}

/** Mercator "stretched latitude" ψ; a rhumb line is straight in (λ, ψ). */
const stretched = (lat: number): number => Math.log(Math.tan(Math.PI / 4 + (Math.max(-89.9999, Math.min(89.9999, lat)) * RAD) / 2));

/** Longitude difference p1 → p2 taking the short way round, in degrees (−180, 180]. */
const shortDeltaLon = (p1: LatLon, p2: LatLon): number => {
  let d = p2.lon - p1.lon;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
};

/** The rhumb line (loxodrome): one compass bearing all the way, so longer than the great circle. */
export function rhumbLine(p1: LatLon, p2: LatLon): Rhumb {
  const dPhi = (p2.lat - p1.lat) * RAD;
  const dLambda = shortDeltaLon(p1, p2) * RAD;
  const dPsi = stretched(p2.lat) - stretched(p1.lat);
  // Along a parallel ψ does not change; q tends to cos φ.
  const q = Math.abs(dPsi) > 1e-12 ? dPhi / dPsi : Math.cos(p1.lat * RAD);
  const distance = Math.hypot(dPhi, q * dLambda) * MEAN_RADIUS_M;
  const bearing = normaliseBearing(Math.atan2(dLambda, dPsi) * DEG);
  return { distance, bearing };
}

/** `segments + 1` points along the rhumb line (straight on a Mercator map). */
export function interpolateRhumb(p1: LatLon, p2: LatLon, segments: number): LatLon[] {
  const n = Math.max(1, Math.round(segments));
  const dLon = shortDeltaLon(p1, p2);
  const psi1 = stretched(p1.lat);
  const psi2 = stretched(p2.lat);
  const out: LatLon[] = [];
  for (let i = 0; i <= n; i += 1) {
    const t = i / n;
    const psi = psi1 + t * (psi2 - psi1);
    const lat = Math.abs(psi2 - psi1) > 1e-12 ? (2 * Math.atan(Math.exp(psi)) - Math.PI / 2) * DEG : p1.lat + t * (p2.lat - p1.lat);
    out.push({ lat, lon: p1.lon + t * dLon });
  }
  out[0] = p1;
  out[n] = { lat: p2.lat, lon: p1.lon + dLon };
  return out;
}

/**
 * Splits a line of [lon, lat] positions wherever it crosses the antimeridian, so a flat map
 * draws it as two pieces at the edges instead of one stroke across the whole world. Input
 * longitudes may run past ±180 (unwrapped); output stays within −180…180.
 */
export function splitAtAntimeridian(points: readonly LatLon[]): [number, number][][] {
  if (points.length === 0) return [];
  // Unwrap first, so each step is the short way round.
  const unwrapped: LatLon[] = [];
  for (const p of points) {
    const prev = unwrapped[unwrapped.length - 1];
    if (!prev) {
      unwrapped.push({ lat: p.lat, lon: wrapLongitude(p.lon) });
      continue;
    }
    let d = wrapLongitude(p.lon) - wrapLongitude(prev.lon);
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    unwrapped.push({ lat: p.lat, lon: prev.lon + d });
  }
  const pieces: [number, number][][] = [];
  let shift = 0;
  let current: [number, number][] = [];
  const first = unwrapped[0];
  if (first) current.push([first.lon, first.lat]);
  for (let i = 1; i < unwrapped.length; i += 1) {
    const a = unwrapped[i - 1];
    const b = unwrapped[i];
    if (!a || !b) continue;
    const ax = a.lon + shift;
    const bx = b.lon + shift;
    if (bx > 180 || bx < -180) {
      const edge = bx > 180 ? 180 : -180;
      const t = (edge - ax) / (bx - ax);
      const lat = a.lat + t * (b.lat - a.lat);
      current.push([edge, lat]);
      pieces.push(current);
      shift += bx > 180 ? -360 : 360;
      current = [[-edge, lat]];
    }
    current.push([b.lon + shift, b.lat]);
  }
  pieces.push(current);
  return pieces.filter((piece) => piece.length >= 2);
}
