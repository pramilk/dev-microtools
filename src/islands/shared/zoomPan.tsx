import { useEffect, useRef } from 'preact/hooks';
import { MIN_ZOOM, ZOOM_STEP, type ViewBox, clientToVirtual } from '../../lib/tools/mapProjections';

/** Zoom and pan for the SVG maps that move their viewBox. A drag moves, a click picks. */

/** Further than this, in screen pixels, a press is a drag and not a click. */
const CLICK_SLOP_PX = 4;
export const WHEEL_STEP = 1.25;

export const toBox = (svg: Element, box: ViewBox, clientX: number, clientY: number): [number, number] | null =>
  clientToVirtual(box, svg.getBoundingClientRect(), clientX, clientY);

/** Pointer dragging reported in viewBox units, remembering whether the press became a drag. */
export function useDrag(unitsAcross: number, onDrag: (dx: number, dy: number) => void) {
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
export function useWheel(onWheel: (event: WheelEvent) => void) {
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

export const ARROWS: Record<string, [number, number]> = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

/** Arrow keys move, + and − zoom, 0 resets. */
export const viewKeys = (move: (x: number, y: number) => void, zoomBy: (factor: number) => void, reset: () => void) => (event: KeyboardEvent) => {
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

export function ZoomControls({ name, zoom, max, onZoom, onReset, canReset }: ZoomProps) {
  return (
    <span class="tool-bar__group zoom-controls" role="group" aria-label={`Zoom ${name}`}>
      <button type="button" class="btn" onClick={() => onZoom(1 / ZOOM_STEP)} disabled={zoom <= MIN_ZOOM} title="Zoom out (−)">
        <span aria-hidden="true">−</span>
        <span class="sr-only">Zoom out</span>
      </button>
      <span class="field__hint tnum zoom-controls__value" style="min-width:5ch;text-align:center" aria-live="polite">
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
