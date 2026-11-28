import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { SPECS_CHECKED, VERIFIED_LABEL } from '../lib/tools/data/photoSpecs';
import { validateImageFile } from '../lib/tools/imageCompress';
import {
  type Adjust,
  CHECK_YOURSELF,
  type Check,
  type FaceFacts,
  NO_ADJUST,
  PHOTO_SPECS,
  PRINT_DPI,
  type PhotoSpec,
  SHEETS,
  type SizeLimit,
  covers,
  digitalDefaults,
  fitToSize,
  frameFor,
  layoutSheet,
  mmToPx,
  reportText,
  runChecks,
  setJpegDpi,
  summarise,
} from '../lib/tools/passportPhoto';
import { measurePixels } from '../lib/tools/passportPixels';
import { messageFrom } from '../lib/tools/result';
import BackgroundRemoveWorker from '../workers/backgroundRemove.worker?worker';
import type { BackgroundRemoveWorkerRequest, BackgroundRemoveWorkerResult } from '../workers/backgroundRemove.worker';
import { CopyButton } from './shared/CopyButton';
import { ErrorMessage } from './shared/ErrorMessage';
import { FileDropzone } from './shared/FileDropzone';
import { downloadUrl } from './shared/downloadUrl';
import { detectFaces } from './shared/faceLandmarks';
import { formatBytes } from './shared/formatBytes';
import { encodeJpeg, loadPhoto, readPixels, renderPhoto, renderSheet, replaceBackground } from './shared/photoCanvas';
import { useWorkerTask } from './shared/useWorkerTask';

// Deliberately no share link, as with the other image tools: the input is a photo of a person,
// which cannot and should not travel in a URL.

const SAMPLE_URL = '/samples/face-sample.jpg';
/** One head and shoulders out of the bundled crew portrait. */
const SAMPLE_REGION = { x: 0.17, y: 0.145, width: 0.28, height: 0.192 };
const PREVIEW_WIDTH = 420;
const CUSTOM = 'custom';

const BACKGROUNDS = [
  { id: 'keep', name: 'Keep the original', colour: '' },
  { id: 'white', name: 'White', colour: '#ffffff' },
  { id: 'offwhite', name: 'Off-white', colour: '#f7f6f2' },
  { id: 'grey', name: 'Light grey', colour: '#e5e5e5' },
  { id: 'cream', name: 'Cream', colour: '#f3efe2' },
] as const;

const customSpec = (widthMm: number, heightMm: number): PhotoSpec => ({
  id: CUSTOM,
  name: 'Custom size',
  widthMm,
  heightMm,
  printable: true,
  head: { min: 0.65, max: 0.75 },
  headText: 'Set to about 70% of the height',
  background: 'Whatever your application asks for',
  fill: '#ffffff',
  digital: null,
  editing: null,
  notes: [],
  verified: 'unofficial',
  sources: [],
});

interface Photo {
  canvas: HTMLCanvasElement;
  faces: number;
  face: FaceFacts | null;
}

const STATUS_MARK = { pass: '✓', warn: '!', fail: '✕' } as const;
const number = (event: Event): number => Number((event.target as HTMLInputElement).value);

export default function PassportPhotoMaker() {
  const [specId, setSpecId] = useState(PHOTO_SPECS[0]?.id ?? CUSTOM);
  const [custom, setCustom] = useState({ width: 35, height: 45 });
  const [file, setFile] = useState<File | null>(null);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [adjust, setAdjust] = useState<Adjust>(NO_ADJUST);
  const [background, setBackground] = useState<string>('keep');
  const [replaced, setReplaced] = useState<{ colour: string; canvas: HTMLCanvasElement } | null>(null);
  const [checks, setChecks] = useState<Check[]>([]);
  const [guides, setGuides] = useState(true);
  const [sheetId, setSheetId] = useState('4x6');
  const [limit, setLimit] = useState<SizeLimit>(() => digitalDefaults(PHOTO_SPECS[0] ?? customSpec(35, 45)));
  const [saved, setSaved] = useState('');
  const preview = useRef<HTMLCanvasElement>(null);
  const request = useRef(0);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const cutout = useWorkerTask<BackgroundRemoveWorkerRequest, BackgroundRemoveWorkerResult>(() => new BackgroundRemoveWorker());

  const spec = specId === CUSTOM ? customSpec(custom.width, custom.height) : (PHOTO_SPECS.find((s) => s.id === specId) ?? customSpec(35, 45));
  const aspect = spec.widthMm / spec.heightMm;
  const colour = BACKGROUNDS.find((b) => b.id === background)?.colour ?? '';
  const source = photo ? (colour && replaced?.colour === colour ? replaced.canvas : photo.canvas) : null;
  const face = photo?.face ?? null;
  const frame = useMemo(() => (face ? frameFor(face, aspect, spec.head, adjust) : null), [face, aspect, spec.head?.min, spec.head?.max, adjust]);

  useEffect(() => {
    setLimit(digitalDefaults(spec));
    setSaved('');
    setAdjust(NO_ADJUST);
  }, [specId, custom.width, custom.height]);

  const open = async (chosen: Blob, region?: typeof SAMPLE_REGION) => {
    const id = (request.current += 1);
    setError(null);
    setPhoto(null);
    setReplaced(null);
    setChecks([]);
    setSaved('');
    setAdjust(NO_ADJUST);
    setBusy('Looking for the face… the first photo also downloads the on-device model (about 13 MB).');
    try {
      const canvas = await loadPhoto(chosen, region);
      const found = await detectFaces(canvas);
      if (id !== request.current) return;
      setPhoto({ canvas, faces: found.count, face: found.face });
    } catch (problem) {
      if (id === request.current) setError(messageFrom(problem, 'This photo could not be processed.'));
    } finally {
      if (id === request.current) setBusy('');
    }
  };

  const choose = (chosen: File | null) => {
    setFile(chosen);
    if (!chosen) return clear();
    const valid = validateImageFile(chosen);
    if (!valid.ok) {
      setPhoto(null);
      setError(valid.error);
      return;
    }
    void open(chosen);
  };

  const loadExample = async () => {
    setError(null);
    try {
      const response = await fetch(SAMPLE_URL);
      if (!response.ok) throw new Error('Could not load the sample photo.');
      const blob = await response.blob();
      setFile(new File([blob], 'sample-portrait.jpg', { type: 'image/jpeg' }));
      await open(blob, SAMPLE_REGION);
    } catch (problem) {
      setError(messageFrom(problem, 'Could not load the sample photo.'));
    }
  };

  function clear() {
    request.current += 1;
    setFile(null);
    setPhoto(null);
    setReplaced(null);
    setChecks([]);
    setError(null);
    setBusy('');
    setSaved('');
    setAdjust(NO_ADJUST);
    setBackground('keep');
  }

  // A new background is worked out once per photo and colour.
  useEffect(() => {
    if (!photo || !colour || replaced?.colour === colour) return;
    const id = request.current;
    setBusy('Changing the background…');
    replaceBackground(photo.canvas, colour, cutout.run).then(
      (canvas) => {
        if (id !== request.current) return;
        setReplaced({ colour, canvas });
        setBusy('');
      },
      (problem: unknown) => {
        if (id !== request.current) return;
        setError(messageFrom(problem, 'The background could not be changed.'));
        setBackground('keep');
        setBusy('');
      }
    );
  }, [photo, colour]);

  // Draws the preview, then measures it.
  useEffect(() => {
    if (!photo) return;
    const outputHeight = spec.printable ? mmToPx(spec.heightMm) : limit.height;
    let pixels = null;
    try {
      if (source && frame && preview.current) {
        const drawn = renderPhoto(source, frame, PREVIEW_WIDTH, Math.round(PREVIEW_WIDTH / aspect), spec.fill);
        preview.current.width = drawn.width;
        preview.current.height = drawn.height;
        preview.current.getContext('2d')?.drawImage(drawn, 0, 0);
        const width = (frame.headPx * 0.75) / frame.width;
        pixels = measurePixels(readPixels(drawn), drawn.width, drawn.height, {
          x: (frame.faceX - frame.x) / frame.width - width / 2,
          y: (frame.crownY - frame.y) / frame.height,
          width,
          height: frame.headPx / frame.height,
        });
      }
      setChecks(runChecks({ faces: photo.faces, face: photo.face, frame, head: spec.head, pixels, imageWidth: photo.canvas.width, imageHeight: photo.canvas.height, outputHeight }));
    } catch (problem) {
      setError(messageFrom(problem, 'The preview could not be drawn.'));
    }
  }, [source, frame, specId, aspect, limit.height]);

  const change = (part: Partial<Adjust>) => setAdjust((a) => ({ ...a, ...part }));
  const move = (dx: number, dy: number) => setAdjust((a) => ({ ...a, dx: a.dx + dx, dy: a.dy + dy }));

  const save = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    downloadUrl(url, name);
    URL.revokeObjectURL(url);
  };

  const withDpi = async (canvas: HTMLCanvasElement, dpi: number): Promise<Blob> => {
    const blob = await encodeJpeg(canvas, 0.95);
    return new Blob([setJpegDpi(new Uint8Array(await blob.arrayBuffer()), dpi)], { type: 'image/jpeg' });
  };

  const printCanvas = () => (source && frame ? renderPhoto(source, frame, mmToPx(spec.widthMm), mmToPx(spec.heightMm), spec.fill) : null);

  const attempt = async (work: () => Promise<void>) => {
    setError(null);
    setSaved('');
    try {
      await work();
    } catch (problem) {
      setError(messageFrom(problem, 'The photo could not be saved.'));
    }
  };

  const downloadPrint = () =>
    attempt(async () => {
      const canvas = printCanvas();
      if (!canvas) return;
      save(await withDpi(canvas, PRINT_DPI), `${spec.id}-photo-${spec.widthMm}x${spec.heightMm}mm.jpg`);
    });

  const sheet = SHEETS.find((s) => s.id === sheetId) ?? SHEETS[0];
  const layout = sheet ? layoutSheet(sheet, spec.widthMm, spec.heightMm) : null;

  const downloadSheet = () =>
    attempt(async () => {
      const canvas = printCanvas();
      if (!canvas || !layout || !sheet) return;
      const page = renderSheet(canvas, mmToPx(layout.widthMm), mmToPx(layout.heightMm), layout.spots.map((p) => ({ x: mmToPx(p.x), y: mmToPx(p.y) })));
      save(await withDpi(page, PRINT_DPI), `${spec.id}-sheet-${sheet.id}.jpg`);
    });

  const downloadDigital = () =>
    attempt(async () => {
      if (!source || !face) return;
      const { width, height } = limit;
      if (!(width >= 50 && width <= 6000 && height >= 50 && height <= 6000)) throw new Error('Width and height must be between 50 and 6000 pixels.');
      if (limit.maxKB > 0 && limit.minKB > limit.maxKB) throw new Error('The smallest file size is larger than the largest.');
      // The online copy can have its own shape and head size.
      const digital = frameFor(face, width / height, spec.digital?.head ?? spec.head, adjust);
      const fitted = await fitToSize(
        async (w, h, quality) => {
          const blob = await encodeJpeg(renderPhoto(source, digital, w, h, spec.fill), quality);
          return { data: blob, bytes: blob.size };
        },
        { ...limit, minWidth: Math.min(limit.minWidth, width) }
      );
      save(fitted.data, `${spec.id}-digital-${fitted.width}x${fitted.height}.jpg`);
      const blank = covers(digital, source.width, source.height) ? '' : ' The photo does not reach every edge at this shape, so part is filled with plain colour.';
      setSaved(`Saved ${fitted.width} × ${fitted.height} px, ${formatBytes(fitted.bytes)}. ${fitted.problem ?? ''}${blank}`.trim());
    });

  const field = (label: string, key: keyof SizeLimit, hint: string) => (
    <label class="field pph-num">
      <span class="field__label">{label}</span>
      <input class="input" type="number" min="0" value={limit[key]} title={hint} onInput={(event) => setLimit((l) => ({ ...l, [key]: number(event), ...(key === 'width' ? { minWidth: number(event) } : {}) }))} />
    </label>
  );

  const ready = Boolean(source && frame);
  const target = frame ? { top: ((frame.crownY - frame.y) / frame.height) * 100, bottom: ((frame.crownY + frame.headPx - frame.y) / frame.height) * 100 } : null;

  return (
    <div class="tool">
      <div class="tool-bar" role="group" aria-label="Example and clear">
        <button type="button" class="btn" onClick={() => void loadExample()} title="Try it with a sample portrait">
          Load example
        </button>
        <span class="tool-bar__spacer" />
        <button type="button" class="btn" onClick={clear} disabled={!file && !error}>
          Clear
        </button>
      </div>

      <label class="field">
        <span class="field__label">Country and document</span>
        <select class="select" value={specId} aria-label="Country and document" onChange={(event) => setSpecId((event.target as HTMLSelectElement).value)}>
          {PHOTO_SPECS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
          <option value={CUSTOM}>Custom size</option>
        </select>
      </label>

      {specId === CUSTOM && (
        <div class="pph-row">
          {(['width', 'height'] as const).map((side) => (
            <label key={side} class="field pph-num">
              <span class="field__label">{side === 'width' ? 'Width (mm)' : 'Height (mm)'}</span>
              <input class="input" type="number" min="10" max="200" value={custom[side]} onChange={(event) => setCustom((c) => ({ ...c, [side]: Math.max(10, Math.min(200, number(event) || 35)) }))} />
            </label>
          ))}
        </div>
      )}

      <section class="pph-spec" aria-label="Photo requirements">
        <dl>
          <dt>Size</dt>
          <dd>{spec.printable ? `${spec.widthMm} × ${spec.heightMm} mm` : 'Online upload only'}</dd>
          <dt>Head</dt>
          <dd>{spec.headText}</dd>
          <dt>Background</dt>
          <dd>{spec.background}</dd>
          {spec.digital && (
            <>
              <dt>Online copy</dt>
              <dd>
                {spec.digital.widthPx} × {spec.digital.heightPx} px{spec.digital.minKB ? `, at least ${spec.digital.minKB} KB` : ''}
                {spec.digital.maxKB ? `, at most ${spec.digital.maxKB} KB` : ''}
              </dd>
            </>
          )}
          {spec.editing && (
            <>
              <dt>Editing</dt>
              <dd>{spec.editing}</dd>
            </>
          )}
        </dl>
        {spec.notes.map((note) => (
          <p key={note} class="field__hint">
            {note}
          </p>
        ))}
        {spec.sources.length > 0 && (
          <p class="field__hint">
            {VERIFIED_LABEL[spec.verified]} ({SPECS_CHECKED}). Source:{' '}
            {spec.sources.map((s, i) => (
              <span key={s.url}>
                {i > 0 && ' · '}
                <a href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.title}
                </a>
              </span>
            ))}
          </p>
        )}
      </section>

      <FileDropzone file={file} onFileSelected={choose} chooseLabel="Choose a photo of your face" accept="image/*" />
      <p class="field__hint">Use a front-facing photo against a plain wall, with space around your head and shoulders. It stays on your device.</p>
      <ErrorMessage message={error} />
      {busy && (
        <p role="status" class="field__hint">
          {busy}
        </p>
      )}

      {photo && frame && (
        <div class="pph-editor">
          <div>
            <div
              class="pph-stage"
              style={{ aspectRatio: `${spec.widthMm} / ${spec.heightMm}` }}
              tabIndex={0}
              role="group"
              aria-label="Photo position. Drag, or use the arrow keys."
              onKeyDown={(event) => {
                const step: Record<string, [number, number]> = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] };
                const by = step[event.key];
                if (!by) return;
                event.preventDefault();
                move(...by);
              }}
              onPointerDown={(event) => {
                drag.current = { x: event.clientX, y: event.clientY };
                (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
              }}
              onPointerMove={(event) => {
                if (!drag.current) return;
                const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
                move((event.clientX - drag.current.x) / (box.width || 1), (event.clientY - drag.current.y) / (box.height || 1));
                drag.current = { x: event.clientX, y: event.clientY };
              }}
              onPointerUp={() => (drag.current = null)}
              onPointerCancel={() => (drag.current = null)}
            >
              <canvas ref={preview} class="pph-canvas" aria-label="Preview of your photo" role="img" />
              {guides && target && (
                <svg class="pph-guides" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  <line x1="50" y1="0" x2="50" y2="100" />
                  <line x1="0" y1={target.top} x2="100" y2={target.top} />
                  <line x1="0" y1={target.bottom} x2="100" y2={target.bottom} />
                </svg>
              )}
            </div>
            <label class="pph-toggle">
              <input type="checkbox" checked={guides} onChange={(event) => setGuides((event.target as HTMLInputElement).checked)} /> Show guides (top of head, chin, centre)
            </label>
          </div>

          <div class="pph-controls">
            <label class="field">
              <span class="field__label">Zoom</span>
              <input type="range" min="0.7" max="1.4" step="0.01" value={adjust.zoom} onInput={(event) => change({ zoom: number(event) })} />
            </label>
            <label class="field">
              <span class="field__label">Straighten</span>
              <input type="range" min="-10" max="10" step="0.5" value={adjust.turn} onInput={(event) => change({ turn: number(event) })} />
            </label>
            <label class="field">
              <span class="field__label">Top of head</span>
              <input type="range" min="-0.3" max="0.4" step="0.01" value={adjust.crown} title="Move the upper guide to the top of your head or hair" onInput={(event) => change({ crown: number(event) })} />
              <span class="field__hint">The top of the head is estimated: move the upper guide onto it.</span>
            </label>
            <button type="button" class="btn" onClick={() => setAdjust(NO_ADJUST)}>
              Reset position
            </button>
            <label class="field">
              <span class="field__label">Background</span>
              <select class="select" value={background} aria-label="Background" onChange={(event) => setBackground((event.target as HTMLSelectElement).value)}>
                {BACKGROUNDS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            {background !== 'keep' && (
              <p class="msg msg--warning" role="note">
                <span class="msg__icon" aria-hidden="true">
                  !
                </span>
                <span>
                  {spec.editing ? `This authority forbids it: “${spec.editing}” A photo with a changed background may be rejected.` : 'Many authorities reject edited photos. Check yours before using a changed background.'} Check the edges around hair.
                </span>
              </p>
            )}
          </div>
        </div>
      )}

      {checks.length > 0 && (
        <section aria-label="Photo checks">
          <h3 class="pph-heading">{summarise(checks)}</h3>
          <ul class="pph-checks">
            {checks.map((c) => (
              <li key={c.id} class={`pph-check pph-check--${c.status}`}>
                <span class="pph-mark" aria-hidden="true">
                  {STATUS_MARK[c.status]}
                </span>
                <span>
                  <strong>{c.label}</strong>
                  <span class="sr-only">: {c.status === 'pass' ? 'passed' : c.status === 'warn' ? 'check' : 'failed'}.</span> {c.advice}
                </span>
              </li>
            ))}
          </ul>
          <p class="field__hint">These checks are automatic estimates and can be wrong. Passing them does not mean the photo will be accepted. Also check yourself:</p>
          <ul class="field__hint">
            {CHECK_YOURSELF.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <CopyButton value={reportText(spec.name, checks)} label="Copy report" describe="photo check report" />
        </section>
      )}

      {ready && (
        <section aria-label="Downloads">
          {spec.printable && sheet && layout && (
            <>
              <h3 class="pph-heading">Print</h3>
              <div class="pph-row">
                <button type="button" class="btn btn--primary" onClick={() => void downloadPrint()} title={`One photo at ${PRINT_DPI} dots per inch`}>
                  Download photo (JPG)
                </button>
                <select class="select" style="width:auto" value={sheetId} aria-label="Paper size" onChange={(event) => setSheetId((event.target as HTMLSelectElement).value)}>
                  {SHEETS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <button type="button" class="btn" onClick={() => void downloadSheet()}>
                  Download sheet of {layout.spots.length}
                </button>
              </div>
              <p class="field__hint">Print at 100% (actual size), not “fit to page”.</p>
            </>
          )}
          <h3 class="pph-heading">Digital copy</h3>
          <div class="pph-row">
            {field('Width (px)', 'width', 'Width of the saved image')}
            {field('Height (px)', 'height', 'Height of the saved image')}
            {field('Max size (KB)', 'maxKB', '0 means no limit')}
            {field('Min size (KB)', 'minKB', '0 means no limit')}
          </div>
          <button type="button" class="btn btn--primary" onClick={() => void downloadDigital()}>
            Download digital copy
          </button>
          {saved && (
            <p role="status" class="field__hint">
              {saved}
            </p>
          )}
        </section>
      )}

      <style>{`
        .pph-row { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: flex-end; }
        .pph-num { width: 8rem; margin: 0; }
        .pph-spec { border: 1px solid var(--border); border-radius: var(--radius-lg); padding: var(--space-3) var(--space-4); }
        .pph-spec dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: var(--space-1) var(--space-4); margin: 0 0 var(--space-2); }
        .pph-spec dt { color: var(--text-muted); }
        .pph-spec dd { margin: 0; }
        .pph-editor { display: grid; grid-template-columns: minmax(0, 20rem) minmax(0, 1fr); gap: var(--space-4); align-items: start; }
        @media (max-width: 40rem) { .pph-editor { grid-template-columns: minmax(0, 1fr); } }
        .pph-stage { position: relative; width: 100%; max-width: 20rem; cursor: move; touch-action: none; border: 1px solid var(--border-strong); }
        .pph-canvas { display: block; width: 100%; height: 100%; }
        .pph-guides { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
        .pph-guides line { stroke: #e0245e; stroke-width: 1px; stroke-dasharray: 5 4; vector-effect: non-scaling-stroke; }
        .pph-toggle { display: flex; gap: var(--space-2); align-items: center; margin-top: var(--space-2); font-size: var(--text-sm); }
        .pph-controls input[type='range'] { width: 100%; accent-color: var(--accent); }
        .pph-heading { margin: var(--space-3) 0 var(--space-2); font-size: var(--text-lg); }
        .pph-checks { list-style: none; padding: 0; margin: 0; display: grid; gap: var(--space-1); }
        .pph-check { display: flex; gap: var(--space-2); align-items: baseline; margin: 0; }
        .pph-mark { width: 1.2rem; text-align: center; font-weight: 700; }
        .pph-check--pass .pph-mark { color: var(--success); }
        .pph-check--warn .pph-mark { color: var(--warning); }
        .pph-check--fail .pph-mark { color: var(--danger); }
      `}</style>
    </div>
  );
}
