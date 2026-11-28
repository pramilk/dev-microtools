// Regenerates src/lib/tools/data/worldLand110m.ts, the coarse world outline drawn behind the
// GeoJSON Viewer's map.
//
// Source: Natural Earth 1:110m land (public domain), as packaged in the `world-atlas` npm
// package (ISC). It is deliberately NOT a dependency: fetch it once, outside the repo, and pass
// the path in:
//
//   npm pack world-atlas@2.0.2 && tar -xzf world-atlas-2.0.2.tgz
//   node scripts/generate-world-land.mjs package/land-110m.json
//
// The TopoJSON arcs are decoded here by hand (quantized, delta-encoded; a negative arc index
// means "this arc reversed"), so no TopoJSON library is needed either. Coordinates are rounded
// to 0.1 degree — finer than that is false precision for a 1:110m outline, and it keeps the
// lazily-loaded chunk small.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const inPath = process.argv[2];
if (!inPath) {
  console.error('Usage: node scripts/generate-world-land.mjs <path/to/land-110m.json>');
  process.exit(1);
}

const DECIMALS = 1;
const outPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'lib', 'tools', 'data', 'worldLand110m.ts');

const topo = JSON.parse(readFileSync(inPath, 'utf8'));
const [sx, sy] = topo.transform.scale;
const [tx, ty] = topo.transform.translate;

const arcs = topo.arcs.map((arc) => {
  let x = 0;
  let y = 0;
  return arc.map(([dx, dy]) => {
    x += dx;
    y += dy;
    return [x * sx + tx, y * sy + ty];
  });
});

const arcPoints = (index) => (index < 0 ? arcs[~index].slice().reverse() : arcs[index]);
const factor = 10 ** DECIMALS;
const round = (v) => Math.round(v * factor) / factor;

// world-atlas polygons are spherical: Russia, Fiji and Antarctica cross the antimeridian
// without being split there. Drawn on a flat map that becomes a line straight across the
// world, so each ring is cut at ±180° here, once, instead of at runtime:
//  1. unwrap longitudes so the ring is continuous (it may then run past ±180);
//  2. a ring whose unwrapped longitudes end 360° from where they started goes round a pole
//     (Antarctica) — close it along that pole;
//  3. draw a copy shifted by ±360° wherever the ring spills past the edge, and clip every copy
//     to −180…180 (Sutherland–Hodgman against the two meridians).
function unwrap(points) {
  const out = [[points[0][0], points[0][1]]];
  for (let i = 1; i < points.length; i += 1) {
    let d = points[i][0] - points[i - 1][0];
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    out.push([out[i - 1][0] + d, points[i][1]]);
  }
  return out;
}

function clipX(ring, limit, keepBelow) {
  const inside = (p) => (keepBelow ? p[0] <= limit : p[0] >= limit);
  const out = [];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (inside(a)) out.push(a);
    if (inside(a) !== inside(b)) {
      const t = (limit - a[0]) / (b[0] - a[0]);
      out.push([limit, a[1] + t * (b[1] - a[1])]);
    }
  }
  return out;
}

function cutAtAntimeridian(points) {
  let ring = unwrap(points);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (Math.abs(last[0] - first[0]) > 180) {
    const meanLat = ring.reduce((sum, p) => sum + p[1], 0) / ring.length;
    const pole = meanLat < 0 ? -90 : 90;
    ring = [...ring, [last[0], pole], [first[0], pole]];
  } else if (first[0] === last[0] && first[1] === last[1]) {
    ring = ring.slice(0, -1); // the clipper works on implicitly closed rings
  }
  const lons = ring.map((p) => p[0]);
  const min = Math.min(...lons);
  const max = Math.max(...lons);
  const pieces = [];
  for (const shift of [-360, 0, 360]) {
    if (max + shift <= -180 || min + shift >= 180) continue;
    let copy = ring.map(([lon, lat]) => [lon + shift, lat]);
    copy = clipX(clipX(copy, 180, true), -180, false);
    if (copy.length >= 3) pieces.push(copy);
  }
  return pieces;
}

const rings = [];
let cut = 0;
for (const geometry of topo.objects.land.geometries) {
  const polygons = geometry.type === 'Polygon' ? [geometry.arcs] : geometry.arcs;
  for (const polygon of polygons) {
    for (const ring of polygon) {
      const points = [];
      for (const arcIndex of ring) {
        const pts = arcPoints(arcIndex);
        // Consecutive arcs share their join point; skip the duplicate.
        for (let i = points.length === 0 ? 0 : 1; i < pts.length; i += 1) points.push(pts[i]);
      }
      const pieces = cutAtAntimeridian(points);
      if (pieces.length !== 1) cut += 1;
      for (const piece of pieces) {
        const flat = [];
        let prev = null;
        for (const [lon, lat] of piece) {
          const p = [round(lon), round(lat)];
          if (prev && prev[0] === p[0] && prev[1] === p[1]) continue;
          flat.push(p[0], p[1]);
          prev = p;
        }
        // Rounding collapses the smallest islands to a point or a sliver; drop them.
        if (flat.length >= 6) rings.push(flat);
      }
    }
  }
}
console.log(`Cut ${cut} rings at the antimeridian.`);

const pointCount = rings.reduce((n, r) => n + r.length / 2, 0);
const source = `// GENERATED by scripts/generate-world-land.mjs — do not edit by hand.
//
// Natural Earth 1:110m land outline (public domain, https://www.naturalearthdata.com/), via the
// world-atlas package (ISC). ${rings.length} rings, ${pointCount} points, rounded to ${DECIMALS === 1 ? '0.1' : `1e-${DECIMALS}`} degree.
// Each ring is a flat [lon, lat, lon, lat, ...] array. Used only as orientation behind the
// GeoJSON Viewer's map, and imported dynamically so no other page downloads it.

export const WORLD_LAND_RINGS: readonly (readonly number[])[] = [
${rings.map((r) => `  [${r.join(',')}],`).join('\n')}
];
`;

writeFileSync(outPath, source);
console.log(`Wrote ${outPath}: ${rings.length} rings, ${pointCount} points, ${source.length} bytes`);
