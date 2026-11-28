import type { PlaceEclipse, ShadowView } from '../lib/tools/lunarEclipse';
import { KIND_LABEL, MAP_MOON_RADIUS, longDate } from '../lib/tools/eclipseMap';
import { MOON_COLORS, SUN_COLORS, SUN_DISC_RADIUS, SUN_GLOW_RADIUS, clockTime, dateIn, sunRays } from '../lib/tools/sunMap';

function SunGradients({ id }: { id: string }) {
  return (
    <defs>
      <radialGradient id={`${id}-glow`}>
        <stop offset="0.25" stop-color={SUN_COLORS.disc} stop-opacity="0.75" />
        <stop offset="1" stop-color={SUN_COLORS.disc} stop-opacity="0" />
      </radialGradient>
      <radialGradient id={`${id}-disc`}>
        <stop offset="0" stop-color={SUN_COLORS.core} />
        <stop offset="1" stop-color={SUN_COLORS.disc} />
      </radialGradient>
    </defs>
  );
}

/** A Sun with a glow and rays, centred on 0,0 in map units. */
/** `line` thins the strokes where the symbol is drawn enlarged. */
function SunSymbol({ id, line = 1 }: { id: string; line?: number }) {
  return (
    <>
      <SunGradients id={id} />
      <circle r={SUN_GLOW_RADIUS} fill={`url(#${id}-glow)`} />
      <path d={sunRays(0, 0)} fill="none" stroke={SUN_COLORS.edge} stroke-width={2.5 * line} stroke-linecap="round" />
      <circle r={SUN_DISC_RADIUS} fill={`url(#${id}-disc)`} stroke={SUN_COLORS.edge} stroke-width={1.5 * line} />
    </>
  );
}

interface MarkProps {
  x: number;
  y: number;
  /** The map's zoom, so the symbol stays the same size on screen. */
  zoom: number;
}

/** Where the Sun is overhead. */
export function MapSun({ x, y, zoom }: MarkProps) {
  return (
    <g class="ecl-map-sun" transform={`translate(${x} ${y}) scale(${1 / zoom})`}>
      <title>The Sun is overhead here</title>
      <SunSymbol id="ecl-map-sun" />
    </g>
  );
}

/** Where the Moon is overhead: lit when full (lunar eclipse), dark when new (solar). */
export function MapMoon({ x, y, zoom, lit }: MarkProps & { lit: boolean }) {
  const r = MAP_MOON_RADIUS;
  return (
    <g class="ecl-map-moon" transform={`translate(${x} ${y}) scale(${1 / zoom})`}>
      <title>The Moon is overhead here</title>
      <circle r={r} fill={lit ? MOON_COLORS.lit : MOON_COLORS.dark} stroke={MOON_COLORS.edge} stroke-width="1.2" />
      {lit && (
        <g fill="#b9b6a3">
          <circle cx={-r * 0.35} cy={-r * 0.2} r={r * 0.22} />
          <circle cx={r * 0.3} cy={r * 0.3} r={r * 0.28} />
          <circle cx={r * 0.2} cy={-r * 0.45} r={r * 0.14} />
        </g>
      )}
    </g>
  );
}

/** A star-like outline of uneven points around the Sun. */
function coronaStreamers(unit: number): string {
  const lengths = [2.3, 1.7, 1.9, 1.5, 2.1, 1.6, 1.8, 1.5, 2.2, 1.6, 2, 1.5];
  const points = lengths.flatMap((length, i) => {
    const at = (turn: number, r: number) => `${(unit * r * Math.cos(turn)).toFixed(1)} ${(unit * r * Math.sin(turn)).toFixed(1)}`;
    const angle = (i * 2 * Math.PI) / lengths.length;
    return [at(angle, length), at(angle + Math.PI / lengths.length, 1.15)];
  });
  return `M${points.join('L')}Z`;
}

/** The two discs as they appear from the chosen place, the Sun fixed in the middle. */
export function SunDiscs({ x, y, radius, covered }: { x: number; y: number; radius: number; covered: number }) {
  const unit = 34;
  return (
    <svg class="ecl-discs" viewBox="-110 -80 220 160" role="img" aria-label={`The Sun with ${Math.round(covered * 100)}% of its disc covered by the Moon`}>
      <rect x="-110" y="-80" width="220" height="160" class={covered > 0.999 ? 'ecl-sky ecl-sky--dark' : 'ecl-sky'} />
      {covered > 0.999 && (
        // In totality the Sun's outer atmosphere shows: a bright inner ring fading into uneven streamers.
        <g class="ecl-corona">
          <radialGradient id="ecl-corona-fade" gradientUnits="userSpaceOnUse" cx="0" cy="0" r={unit * 2.3}>
            <stop offset="0.42" stop-color="#ffffff" stop-opacity="1" />
            <stop offset="0.55" stop-color="#dfe6ff" stop-opacity="0.55" />
            <stop offset="1" stop-color="#9fb0e8" stop-opacity="0" />
          </radialGradient>
          <filter id="ecl-corona-soft" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation={unit * 0.1} />
          </filter>
          <path d={coronaStreamers(unit)} fill="url(#ecl-corona-fade)" filter="url(#ecl-corona-soft)" />
          <circle r={unit * 1.5} fill="url(#ecl-corona-fade)" />
        </g>
      )}
      {/* The same glow and rays as on the map, enlarged; in totality only the corona shows. */}
      <g transform={`scale(${unit / SUN_DISC_RADIUS})`} visibility={covered > 0.999 ? 'hidden' : undefined}>
        <SunSymbol id="ecl-disc-sun" line={0.4} />
      </g>
      <circle cx={x * unit} cy={-y * unit} r={radius * unit} class="ecl-moon" />
    </svg>
  );
}

/** The Moon crossing the Earth's shadow, the shadow fixed in the middle. */
export function MoonInShadow({ x, y, umbra, penumbra }: ShadowView) {
  const unit = 16;
  const inside = Math.hypot(x, y);
  const where = inside + 1 <= umbra ? 'fully inside the dark shadow' : inside - 1 < umbra ? 'partly inside the dark shadow' : inside - 1 < penumbra ? 'in the faint outer shadow' : 'clear of the shadow';
  // The window grows with the shadow, so the whole of it is always in view.
  const half = (penumbra + 1.2) * unit;
  return (
    <svg class="ecl-discs" viewBox={`${-half * 1.375} ${-half} ${half * 2.75} ${half * 2}`} role="img" aria-label={`The Moon ${where}`}>
      <rect x={-half * 1.375} y={-half} width={half * 2.75} height={half * 2} class="ecl-sky ecl-sky--dark" />
      <circle r={penumbra * unit} class="ecl-penumbra" />
      <circle r={umbra * unit} class="ecl-umbra-disc" />
      <circle cx={x * unit} cy={-y * unit} r={unit} class={inside + 1 <= umbra ? 'ecl-lunar ecl-lunar--red' : 'ecl-lunar'} />
      {/* The part of the Moon inside the dark shadow, tinted. */}
      <clipPath id="ecl-moon-clip">
        <circle cx={x * unit} cy={-y * unit} r={unit} />
      </clipPath>
      {inside + 1 > umbra && <circle r={umbra * unit} class="ecl-bite" clip-path="url(#ecl-moon-clip)" />}
    </svg>
  );
}

interface PlaceListProps {
  title: string;
  items: readonly PlaceEclipse[];
  zone: string;
  onOpen: (item: PlaceEclipse) => void;
}

/** Eclipses seen from one place, by date; the date opens one on the map. */
export function PlaceList({ title, items, zone, onOpen }: PlaceListProps) {
  return (
    <div class="ecl-upcoming">
      <table aria-label={title}>
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Eclipse</th>
            <th scope="col">Maximum</th>
            <th scope="col">From here</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={`${item.type}-${item.ms}`}>
              <td>
                <button type="button" class="ecl-link" onClick={() => onOpen(item)} title="Show this eclipse on the map">
                  {longDate(Date.parse(dateIn(item.ms, zone)))}
                </button>
              </td>
              <td>
                {KIND_LABEL[item.kind]} {item.type}
              </td>
              <td class="tnum">{clockTime(item.ms, zone)}</td>
              <td>{item.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
