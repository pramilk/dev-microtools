import { useState } from 'preact/hooks';
import { type DayBounds } from '../lib/tools/solar';
import { CHART, SKY_RADIUS, SKY_SIZE, type SunSample, chartX, chartY, clockTime, elevationPath, skyPath, skyXY } from '../lib/tools/sunMap';
import { compassPoint } from '../lib/tools/geoCoordinates';

export interface SunSeries {
  /** "21 June" etc. */
  label: string;
  bounds: DayBounds;
  samples: SunSample[];
}

interface Props {
  /** The chosen day. */
  day: SunSeries;
  /** Fixed days of the same year, drawn faintly for comparison. */
  references: readonly SunSeries[];
  /** The chosen instant and where the Sun is then. */
  now: SunSample;
  zone: string;
}

const Y_TICKS = [90, 60, 30, 0, -30, -60, -90];
const X_HOURS = [0, 3, 6, 9, 12, 15, 18, 21, 24];
const HOUR = 3_600_000;

const degrees = (value: number): string => `${value.toFixed(1)}°`;

/** The Sun's height through the day, and its path across the sky dome. */
export function SunPathCharts({ day, references, now, zone }: Props) {
  const [hover, setHover] = useState<SunSample | null>(null);
  const plotBottom = CHART.height - CHART.bottom;
  const plotRight = CHART.width - CHART.right;

  const handleMove = (event: PointerEvent) => {
    const rect = (event.currentTarget as Element).getBoundingClientRect();
    if (rect.width <= 0) return;
    const x = ((event.clientX - rect.left) / rect.width) * CHART.width;
    let best: SunSample | null = null;
    for (const s of day.samples) if (!best || Math.abs(chartX(s.ms, day.bounds) - x) < Math.abs(chartX(best.ms, day.bounds) - x)) best = s;
    setHover(best);
  };

  const shown = hover ?? now;
  const [sunX, sunY] = skyXY(now);

  return (
    <div class="sun-charts">
      <figure class="sun-figure sun-figure--height">
        <figcaption class="field__label">
          <span>Height of the Sun through the day</span>
        </figcaption>
        <div class="sun-scroll">
          <svg
            class="sun-chart"
            viewBox={`0 0 ${CHART.width} ${CHART.height}`}
            role="img"
            aria-label={`Line chart of the Sun's height above the horizon on ${day.label}`}
            onPointerMove={handleMove}
            onPointerDown={handleMove}
            onPointerLeave={() => setHover(null)}
          >
            {/* Twilight bands: 6° steps below the horizon, darker as the sky does. */}
            {[0, -6, -12, -18].map((top) => (
              <rect
                key={top}
                class="sun-band"
                x={CHART.left}
                width={plotRight - CHART.left}
                y={chartY(top)}
                height={(top === -18 ? plotBottom : chartY(top - 6)) - chartY(top)}
                style={`opacity:${0.05 + (-top / 6) * 0.04}`}
              />
            ))}
            {Y_TICKS.map((t) => (
              <g key={t}>
                <line class={t === 0 ? 'sun-horizon' : 'sun-grid'} x1={CHART.left} x2={plotRight} y1={chartY(t)} y2={chartY(t)} />
                <text class="sun-tick" x={CHART.left - 6} y={chartY(t) + 4} text-anchor="end">
                  {t}°
                </text>
              </g>
            ))}
            {X_HOURS.map((h) => {
              const x = chartX(Math.min(day.bounds.end, day.bounds.start + h * HOUR), day.bounds);
              return (
                <text key={h} class="sun-tick" x={x} y={CHART.height - 6} text-anchor={h === 0 ? 'start' : h === 24 ? 'end' : 'middle'}>
                  {h === 24 ? '24:00' : clockTime(day.bounds.start + h * HOUR, zone)}
                </text>
              );
            })}
            {references.map((r, i) => (
              <path key={r.label} class={`sun-reference sun-reference--${i}`} d={elevationPath(r.samples, r.bounds)} />
            ))}
            <path class="sun-line" d={elevationPath(day.samples, day.bounds)} />
            {hover && <line class="sun-crosshair" x1={chartX(hover.ms, day.bounds)} x2={chartX(hover.ms, day.bounds)} y1={CHART.top} y2={plotBottom} />}
            <circle class="sun-dot" cx={chartX(shown.ms, day.bounds)} cy={chartY(shown.elevation)} r="5" />
          </svg>
        </div>
        <p class="field__hint tnum sun-readout">
          {clockTime(shown.ms, zone)} · {degrees(shown.elevation)} {shown.elevation >= 0 ? 'above' : 'below'} the horizon · bearing {Math.round(shown.azimuth) % 360}° (
          {compassPoint(shown.azimuth)})
        </p>
      </figure>

      <figure class="sun-figure sun-figure--sky">
        <figcaption class="field__label">
          <span>Path across the sky</span>
        </figcaption>
        <svg class="sun-sky" viewBox={`0 0 ${SKY_SIZE} ${SKY_SIZE}`} role="img" aria-label={`Sky chart of the Sun's path on ${day.label}`}>
          {[0, 30, 60].map((el) => (
            <circle key={el} class={el === 0 ? 'sun-horizon' : 'sun-grid'} cx={SKY_SIZE / 2} cy={SKY_SIZE / 2} r={((90 - el) / 90) * SKY_RADIUS} fill="none" />
          ))}
          <line class="sun-grid" x1={SKY_SIZE / 2} x2={SKY_SIZE / 2} y1={SKY_SIZE / 2 - SKY_RADIUS} y2={SKY_SIZE / 2 + SKY_RADIUS} />
          <line class="sun-grid" y1={SKY_SIZE / 2} y2={SKY_SIZE / 2} x1={SKY_SIZE / 2 - SKY_RADIUS} x2={SKY_SIZE / 2 + SKY_RADIUS} />
          {(
            [
              ['N', 0, -SKY_RADIUS - 6],
              ['E', SKY_RADIUS + 10, 4],
              ['S', 0, SKY_RADIUS + 16],
              ['W', -SKY_RADIUS - 10, 4],
            ] as const
          ).map(([letter, dx, dy]) => (
            <text key={letter} class="sun-tick" x={SKY_SIZE / 2 + dx} y={SKY_SIZE / 2 + dy} text-anchor="middle">
              {letter}
            </text>
          ))}
          {references.map((r, i) => (
            <path key={r.label} class={`sun-reference sun-reference--${i}`} d={skyPath(r.samples)} />
          ))}
          <path class="sun-line" d={skyPath(day.samples)} />
          {now.elevation >= 0 && <circle class="sun-dot" cx={sunX} cy={sunY} r="6" />}
        </svg>
        <p class="field__hint sun-readout">Looking straight up: the centre is overhead, the outer ring is the horizon.</p>
      </figure>

      <p class="sun-legend field__hint">
        <span>
          <i class="sun-key sun-key--day" aria-hidden="true" /> {day.label}
        </span>
        {references.map((r, i) => (
          <span key={r.label}>
            <i class={`sun-key sun-key--${i}`} aria-hidden="true" /> {r.label}
          </span>
        ))}
      </p>

      <style>{`
        .sun-charts { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: var(--space-4); }
        @media (max-width: 48rem) { .sun-charts { grid-template-columns: minmax(0, 1fr); } }
        .sun-figure { margin: 0; min-width: 0; }
        .sun-scroll { overflow-x: auto; }
        .sun-chart { display: block; width: 100%; min-width: 30rem; height: auto; touch-action: pan-x pan-y; }
        .sun-sky { display: block; width: 100%; max-width: 18rem; height: auto; margin: 0 auto; }
        .sun-readout { margin: var(--space-1) 0 0; }
        /* On a phone the whole day fits the width, with larger tick text to stay legible. */
        @media (max-width: 36rem) {
          .sun-chart { min-width: 0; }
          .sun-chart .sun-tick { font-size: 18px; }
        }
        .sun-band { fill: var(--text); }
        .sun-grid { stroke: var(--border); stroke-width: 1px; fill: none; }
        .sun-horizon { stroke: var(--text-muted); stroke-width: 1.5px; }
        .sun-tick { fill: var(--text-muted); font-size: 11px; font-family: var(--font-sans); }
        .sun-line { fill: none; stroke: var(--accent); stroke-width: 2.5px; stroke-linejoin: round; stroke-linecap: round; }
        .sun-reference { fill: none; stroke: var(--text-muted); stroke-width: 1.5px; }
        .sun-reference--0 { stroke-dasharray: 7 4; }
        .sun-reference--1 { stroke-dasharray: 2 4; }
        .sun-crosshair { stroke: var(--text-muted); stroke-width: 1px; }
        .sun-dot { fill: var(--accent); stroke: var(--paper); stroke-width: 2px; }
        .sun-legend { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin: 0; }
        .sun-key { display: inline-block; width: 1.5rem; vertical-align: middle; border-top: 2px solid var(--text-muted); }
        .sun-key--day { border-top: 3px solid var(--accent); }
        .sun-key--0 { border-top-style: dashed; }
        .sun-key--1 { border-top-style: dotted; }
      `}</style>
    </div>
  );
}
