import type { MultiPolygon } from 'geojson';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  GLOBE_MAX_ZOOM,
  GLOBE_SIZE,
  OVERLAY_HEIGHT,
  OVERLAY_WIDTH,
  type Overlay,
  globePoint,
  globeXY,
  overlayPoint,
  overlayXY,
  renderGlobe,
  rotateGlobe,
  zoomOverlayAt,
} from '../lib/tools/antipode';
import type { LatLon } from '../lib/tools/geoCoordinates';
import { MAX_ZOOM, MIN_ZOOM, ZOOM_STEP, type PanelView, type ViewBox, clientToVirtual, fullView, panPanel, viewBoxOf, zoomPanel } from '../lib/tools/mapProjections';

/** The Antipode Map's two kinds of view, each with its own zoom and pan. A drag moves, a click picks. */

/** Further than this, in screen pixels, a press is a drag and not a click. */
const CLICK_SLOP_PX = 4;
const WHEEL_STEP = 1.25;

const toBox = (svg: Element, box: ViewBox, clientX: number, clientY: number): [number, number] | null =>
  clientToVirtual(box, svg.getBoundingClientRect(), clientX, clientY);

/** Pointer dragging reported in viewBox units, remembering whether the press became a drag. */
function useDrag(unitsAcross: number, onDrag: (dx: number, dy: number) => void) {
  const last = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null);
  const dragged = useRef(false);
  const end = () => {
    last.current = null;
  };
  return {
    /** True when the click that follows a pointerup was really the end of a drag. */
    wasDrag: () => dragged.current,
    handlers: {
      onPointerDown: (event: PointerEvent) => {
        if (event.button !== 0) return;
        dragged.current = false;
        last.current = { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY };
      },
      onPointerMove: (event: PointerEvent) => {
        const from = last.current;
        if (!from) return;
        const target = event.currentTarget as Element;
        if (!dragged.current) {
          if (Math.hypot(event.clientX - from.startX, event.clientY - from.startY) < CLICK_SLOP_PX) return;
          dragged.current = true;
          target.setPointerCapture?.(event.pointerId);
        }
        const width = target.getBoundingClientRect().width;
        const units = width > 0 ? unitsAcross / width : 1;
        last.current = { ...from, x: event.clientX, y: event.clientY };
        onDrag((event.clientX - from.x) * units, (event.clientY - from.y) * units);
      },
      onPointerUp: end,
      onPointerCancel: end,
    },
  };
}

/** Wheel zoom needs a non-passive listener, or the page scrolls at the same time. */
function useWheel(onWheel: (event: WheelEvent) => void) {
  const ref = useRef<SVGSVGElement>(null);
  const handler = useRef(onWheel);
  handler.current = onWheel;
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const listen = (event: WheelEvent) => handler.current(event);
    element.addEventListener('wheel', listen, { passive: false });
    return () => element.removeEventListener('wheel', listen);
  }, []);
  return ref;
}

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

/** Arrow keys move, + and − zoom, 0 resets. */
const viewKeys = (move: (x: number, y: number) => void, zoomBy: (factor: number) => void, reset: () => void) => (event: KeyboardEvent) => {
  const arrow = ARROWS[event.key];
  if (arrow) move(arrow[0], arrow[1]);
  else if (event.key === '+' || event.key === '=') zoomBy(ZOOM_STEP);
  else if (event.key === '-' || event.key === '_') zoomBy(1 / ZOOM_STEP);
  else if (event.key === '0') reset();
  else return;
  event.preventDefault();
};

interface ZoomProps {
  name: string;
  zoom: number;
  max: number;
  onZoom: (factor: number) => void;
  onReset: () => void;
  canReset: boolean;
}

function ZoomControls({ name, zoom, max, onZoom, onReset, canReset }: ZoomProps) {
  return (
    <span class="tool-bar__group antipode-controls" role="group" aria-label={`Zoom ${name}`}>
      <button type="button" class="btn" onClick={() => onZoom(1 / ZOOM_STEP)} disabled={zoom <= MIN_ZOOM} title="Zoom out (−)">
        <span aria-hidden="true">−</span>
        <span class="sr-only">Zoom out</span>
      </button>
      <span class="field__hint tnum antipode-zoom" aria-live="polite">
        {Math.round(zoom * 100)}%
      </span>
      <button type="button" class="btn" onClick={() => onZoom(ZOOM_STEP)} disabled={zoom >= max} title="Zoom in (+)">
        <span aria-hidden="true">+</span>
        <span class="sr-only">Zoom in</span>
      </button>
      <button type="button" class="btn" onClick={onReset} disabled={!canReset} title="Back to the starting view (0)">
        Reset
      </button>
    </span>
  );
}

interface GlobeProps {
  /** The globe starts centred above this point, which is marked on it. */
  point: LatLon;
  land: MultiPolygon | null;
  markerClass: string;
  title: string;
  label: string;
  onPick: (point: LatLon) => void;
}

export function AntipodeGlobe({ point, land, markerClass, title, label, onPick }: GlobeProps) {
  // Null follows the point; dragging gives the globe a centre of its own.
  const [turned, setTurned] = useState<LatLon | null>(null);
  const [zoom, setZoom] = useState(1);
  useEffect(() => setTurned(null), [point.lat, point.lon]);

  const centre = turned ?? point;
  const globe = useMemo(() => (land ? renderGlobe(centre, land, zoom) : null), [centre.lat, centre.lon, land, zoom]);
  const marker = globeXY(centre, point, zoom);

  const zoomBy = (factor: number) => setZoom((z) => Math.max(1, Math.min(GLOBE_MAX_ZOOM, z * factor)));
  const move = (dx: number, dy: number) => setTurned((c) => rotateGlobe(c ?? point, dx, dy, zoom));
  const reset = () => {
    setTurned(null);
    setZoom(1);
  };
  const drag = useDrag(GLOBE_SIZE, move);
  const ref = useWheel((event) => {
    // Zoomed all the way out, let a further scroll down move the page.
    if (event.deltaY > 0 && zoom <= 1) return;
    event.preventDefault();
    zoomBy(event.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP);
  });

  const handleClick = (event: MouseEvent) => {
    if (drag.wasDrag()) return;
    const xy = toBox(event.currentTarget as Element, { x: 0, y: 0, width: GLOBE_SIZE, height: GLOBE_SIZE }, event.clientX, event.clientY);
    const hit = xy ? globePoint(centre, xy[0], xy[1], zoom) : null;
    if (hit) onPick(hit);
  };

  return (
    <figure class="antipode-globe">
      <svg
        ref={ref}
        viewBox={`0 0 ${GLOBE_SIZE} ${GLOBE_SIZE}`}
        role="img"
        aria-label={`${label}. Arrow keys turn it, plus and minus zoom, 0 resets.`}
        // Lower case on purpose: Preact sets SVG attributes verbatim, and "tabIndex" is ignored there.
        tabindex={0}
        // A finger scrolls the page past an untouched globe; once zoomed, every direction turns it.
        style={{ touchAction: zoom > 1 ? 'none' : 'pan-y' }}
        onKeyDown={viewKeys((x, y) => move(x * 24, y * 24), zoomBy, reset)}
        onClick={handleClick}
        {...drag.handlers}
      >
        {globe && (
          <>
            <path class="antipode-sea" d={globe.sphere} />
            <path class="antipode-graticule" d={globe.graticule} />
            <path class="antipode-land" d={globe.land} />
          </>
        )}
        {marker && <circle class={markerClass} cx={marker[0]} cy={marker[1]} r="7" />}
      </svg>
      <figcaption class="field__hint">{title}</figcaption>
      <ZoomControls name={label} zoom={zoom} max={GLOBE_MAX_ZOOM} onZoom={zoomBy} onReset={reset} canReset={zoom > 1 || turned !== null} />
    </figure>
  );
}

interface WorldProps {
  overlay: Overlay | null;
  place: LatLon | null;
  other: LatLon | null;
  onPick: (point: LatLon) => void;
  /** Buttons shown beside the zoom controls. */
  actions: ComponentChildren;
}

const W = OVERLAY_WIDTH;
const H = OVERLAY_HEIGHT;

export function AntipodeWorldMap({ overlay, place, other, onPick, actions }: WorldProps) {
  const [view, setView] = useState<PanelView>(() => fullView(W, H));
  const box = viewBoxOf(view, W, H);
  const { zoom } = view;

  const zoomBy = (factor: number) => setView((v) => zoomPanel(v, factor, W, H));
  /** Moves the map the way a drag of (dx, dy) map units would. */
  const move = (dx: number, dy: number) => setView((v) => panPanel(v, -dx, -dy, W, H));
  const reset = () => setView(fullView(W, H));
  // Drag distances arrive in units of the visible window, so a zoomed map keeps up with the pointer.
  const drag = useDrag(box.width, move);
  const ref = useWheel((event) => {
    if (event.deltaY > 0 && zoom <= MIN_ZOOM) return;
    event.preventDefault();
    const element = ref.current;
    const xy = element ? toBox(element, box, event.clientX, event.clientY) : null;
    if (xy) setView((v) => zoomOverlayAt(v, event.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP, xy[0], xy[1]));
  });

  const handleClick = (event: MouseEvent) => {
    if (drag.wasDrag()) return;
    const xy = toBox(event.currentTarget as Element, box, event.clientX, event.clientY);
    const hit = xy ? overlayPoint(xy[0], xy[1]) : null;
    if (hit) onPick(hit);
  };

  const marker = (p: LatLon, cls: string) => {
    const [x, y] = overlayXY(p);
    // Divided by the zoom so the dot stays the same size on screen.
    return <circle class={cls} cx={x} cy={y} r={7 / zoom} />;
  };

  return (
    <div class="field">
      <div class="field__label">
        <span>Every land mass and its antipode</span>
        <span class="tool-bar__group">
          <ZoomControls name="the world map" zoom={zoom} max={MAX_ZOOM} onZoom={zoomBy} onReset={reset} canReset={zoom > MIN_ZOOM} />
          {actions}
        </span>
      </div>
      <svg
        ref={ref}
        class={`antipode-overlay${zoom > MIN_ZOOM ? ' antipode-overlay--zoomed' : ''}`}
        viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}
        role="img"
        aria-label="World map with every land mass also drawn at its antipode. Arrow keys pan, plus and minus zoom, 0 resets."
        tabindex={0}
        style={{ touchAction: zoom > MIN_ZOOM ? 'none' : 'pan-y' }}
        onKeyDown={viewKeys((x, y) => move((x * box.width) / 10, (y * box.width) / 10), zoomBy, reset)}
        onClick={handleClick}
        {...drag.handlers}
      >
        <rect class="antipode-sea" width={W} height={H} />
        {overlay && (
          <>
            <path class="antipode-graticule" d={overlay.graticule} />
            <path class="antipode-land" d={overlay.land} />
            <path class="antipode-flipped" d={overlay.antipodes} />
          </>
        )}
        {place && marker(place, 'antipode-here')}
        {other && marker(other, 'antipode-there')}
      </svg>
      <span class="antipode-legend field__hint">
        <span>
          <i class="antipode-key antipode-key--land" aria-hidden="true" /> Land
        </span>
        <span>
          <i class="antipode-key antipode-key--flipped" aria-hidden="true" /> Land on the opposite side of the world
        </span>
        <span>
          <i class="antipode-key antipode-key--here" aria-hidden="true" /> Your point
        </span>
        <span>
          <i class="antipode-key antipode-key--there" aria-hidden="true" /> Its antipode
        </span>
        <span>
          Scroll or use + and − to zoom, drag to pan, and click the map or a globe to pick another point. Dragging a globe turns it. Where the two kinds of
          land overlap, you could dig from land to land.
        </span>
      </span>
    </div>
  );
}
