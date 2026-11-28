import { type DigitalSpec, type HeadRange, type PhotoSpec, PHOTO_SPECS } from './data/photoSpecs';

/**
 * Passport and visa photos: where to crop, what to check, how to lay out a print sheet and how to
 * meet a file size. Pure: numbers in, numbers out. The face itself is found elsewhere.
 */

export { PHOTO_SPECS };
export type { DigitalSpec, HeadRange, PhotoSpec };

export interface Point {
  x: number;
  y: number;
}

/** What was found about one face, in source-image pixels and degrees. Blend values are 0 to 1. */
export interface FaceFacts {
  eyes: [Point, Point];
  chin: Point;
  yaw: number;
  pitch: number;
  blink: number;
  lookAway: number;
  mouthOpen: number;
  smile: number;
}

/** Index numbers of the face mesh used here. */
const MESH = { eyeA: [33, 133], eyeB: [362, 263], chin: 152 } as const;

const RAD = Math.PI / 180;

/** Turns the face model's output (positions as fractions of the image) into facts. */
export function faceFacts(
  landmarks: readonly Point[],
  blend: ReadonlyMap<string, number>,
  matrix: readonly number[] | null,
  width: number,
  height: number
): FaceFacts | null {
  const at = (i: number): Point | null => {
    const p = landmarks[i];
    return p ? { x: p.x * width, y: p.y * height } : null;
  };
  const middle = ([a, b]: readonly [number, number]): Point | null => {
    const p = at(a);
    const q = at(b);
    return p && q ? { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } : null;
  };
  const a = middle(MESH.eyeA);
  const b = middle(MESH.eyeB);
  const chin = at(MESH.chin);
  if (!a || !b || !chin) return null;
  const worst = (...names: string[]): number => Math.max(0, ...names.map((n) => blend.get(n) ?? 0));
  // The matrix is column-major; its third column is the direction the face points.
  const fx = matrix?.[8] ?? 0;
  const fy = matrix?.[9] ?? 0;
  const fz = matrix?.[10] ?? 1;
  return {
    eyes: a.x <= b.x ? [a, b] : [b, a],
    chin,
    yaw: Math.atan2(fx, fz) / RAD,
    pitch: Math.atan2(-fy, Math.hypot(fx, fz)) / RAD,
    blink: worst('eyeBlinkLeft', 'eyeBlinkRight'),
    lookAway: worst('eyeLookOutLeft', 'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight', 'eyeLookDownLeft', 'eyeLookDownRight'),
    mouthOpen: worst('jawOpen'),
    smile: worst('mouthSmileLeft', 'mouthSmileRight'),
  };
}

export interface Adjust {
  /** 1 is the automatic size; more makes the head larger. */
  zoom: number;
  /** Shifts as fractions of the frame. */
  dx: number;
  dy: number;
  /** Extra turn in degrees, clockwise. */
  turn: number;
  /** Moves the estimated top of the head, as a fraction of the eye-to-chin distance. Positive is higher. */
  crown: number;
}

export const NO_ADJUST: Adjust = { zoom: 1, dx: 0, dy: 0, turn: 0, crown: 0 };

/** The crop, taken after turning the photo by `angle` degrees about `pivot`. */
export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  pivot: Point;
  /** Chin to crown in source pixels, and where the crown lands after turning. */
  headPx: number;
  crownY: number;
  /** Midline of the face after turning. */
  faceX: number;
}

const rotate = (p: Point, pivot: Point, degrees: number): Point => {
  const c = Math.cos(degrees * RAD);
  const s = Math.sin(degrees * RAD);
  return { x: pivot.x + (p.x - pivot.x) * c - (p.y - pivot.y) * s, y: pivot.y + (p.x - pivot.x) * s + (p.y - pivot.y) * c };
};

/** How far the eyes are from level, degrees clockwise. */
export const tiltOf = ({ eyes: [a, b] }: Pick<FaceFacts, 'eyes'>): number => Math.atan2(b.y - a.y, b.x - a.x) / RAD;

const DEFAULT_HEAD: HeadRange = { min: 0.55, max: 0.7 };
/** The share of the spare height left above the head. */
const ABOVE = 0.4;

export const headTarget = (head: HeadRange | null): number => {
  const { min, max } = head ?? DEFAULT_HEAD;
  return (min + max) / 2;
};

/**
 * The crop that puts the head at the required size: eyes level, face centred. The top of the head
 * is estimated (the eyes sit about halfway between crown and chin), so it can be nudged.
 */
export function frameFor(face: FaceFacts, aspect: number, head: HeadRange | null, adjust: Adjust = NO_ADJUST): Frame {
  const [a, b] = face.eyes;
  const pivot = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const angle = -tiltOf(face) + adjust.turn;
  const chin = rotate(face.chin, pivot, angle);
  const eyeToChin = Math.max(1, chin.y - pivot.y);
  const crownY = pivot.y - eyeToChin * (1 + adjust.crown);
  const headPx = chin.y - crownY;
  const target = headTarget(head);
  const height = headPx / target / Math.max(0.1, adjust.zoom);
  const width = height * aspect;
  const x = pivot.x - width / 2 - adjust.dx * width;
  const y = crownY - (1 - target) * ABOVE * height - adjust.dy * height;
  return { x, y, width, height, angle, pivot, headPx, crownY, faceX: pivot.x };
}

/** Whether the whole crop lies on the photo, so that no blank corner shows. */
export function covers(frame: Frame, width: number, height: number): boolean {
  const corners = [
    { x: frame.x, y: frame.y },
    { x: frame.x + frame.width, y: frame.y },
    { x: frame.x, y: frame.y + frame.height },
    { x: frame.x + frame.width, y: frame.y + frame.height },
  ];
  return corners.map((c) => rotate(c, frame.pivot, -frame.angle)).every((p) => p.x >= -1 && p.y >= -1 && p.x <= width + 1 && p.y <= height + 1);
}

// ---------------------------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------------------------

export type Status = 'pass' | 'warn' | 'fail';

export interface Check {
  id: string;
  label: string;
  status: Status;
  advice: string;
}

/** Measures taken from the pixels. Luminance is 0 to 255. */
export interface PixelFacts {
  faceLight: number;
  /** Difference in brightness between the two sides of the face. */
  sideDifference: number;
  /** Variance of the Laplacian over the face: low means blurred. */
  sharpness: number;
  backgroundLight: number;
  /** Standard deviation of brightness around the head: high means busy or shadowed. */
  backgroundSpread: number;
}

export interface CheckInput {
  faces: number;
  face: FaceFacts | null;
  frame: Frame | null;
  head: HeadRange | null;
  pixels: PixelFacts | null;
  imageWidth: number;
  imageHeight: number;
  /** The height in pixels that the output needs. */
  outputHeight: number;
}

const check = (id: string, label: string, ok: boolean, advice: string, level: Exclude<Status, 'pass'> = 'warn'): Check => ({
  id,
  label,
  status: ok ? 'pass' : level,
  advice: ok ? '' : advice,
});

export function runChecks({ faces, face, frame, head, pixels, imageWidth, imageHeight, outputHeight }: CheckInput): Check[] {
  if (faces === 0 || !face || !frame) {
    return [{ id: 'face', label: 'A face was found', status: 'fail', advice: 'No face was found. Use a clear, front-facing photo with the whole head visible.' }];
  }
  const out: Check[] = [check('one-face', 'Only one person', faces === 1, `${faces} faces were found. Use a photo of one person only.`, 'fail')];
  const share = frame.headPx / frame.height;
  if (head) {
    // A hair's breadth outside is within the error of estimating the crown.
    const small = share < head.min - 0.005;
    const large = share > head.max + 0.005;
    out.push(check('head-size', 'Head size', !small && !large, small ? 'The head is too small in the frame: zoom in.' : 'The head is too large in the frame: zoom out.', 'fail'));
  }
  const offCentre = Math.abs((frame.faceX - (frame.x + frame.width / 2)) / frame.width);
  out.push(check('centred', 'Face centred', offCentre < 0.05, 'Move the photo so that the face is in the middle.'));
  out.push(check('covers', 'Photo fills the frame', covers(frame, imageWidth, imageHeight), 'The photo does not reach the edges. Zoom in, or retake it with more space around the head.', 'fail'));
  out.push(check('level', 'Head held straight', Math.abs(tiltOf(face)) < 8, 'Your head is tilted. It has been levelled here, but a straight retake is better.'));
  out.push(check('facing', 'Facing the camera', Math.abs(face.yaw) < 10 && Math.abs(face.pitch) < 15, Math.abs(face.yaw) >= 10 ? 'Your head is turned. Look straight into the camera.' : 'Your chin is raised or lowered. Hold the camera at eye level.', 'fail'));
  out.push(check('eyes-open', 'Eyes open', face.blink < 0.5, 'Your eyes look closed. Retake with both eyes open.', 'fail'));
  out.push(check('gaze', 'Looking at the camera', face.lookAway < 0.65, 'Your eyes seem to look away. Look at the lens.'));
  out.push(check('mouth', 'Mouth closed', face.mouthOpen < 0.2, 'Close your mouth.', 'fail'));
  out.push(check('expression', 'Neutral expression', face.smile < 0.4, 'Relax your face: no smile.'));
  const available = frame.height;
  out.push(check('resolution', 'Enough detail', available >= outputHeight * 0.9, 'The face is small in this photo, so the result will be soft. Use a higher-resolution photo or stand closer.'));
  if (pixels) {
    out.push(check('sharp', 'In focus', pixels.sharpness >= 30, 'The face looks blurred. Retake with the camera steady and focused.'));
    out.push(check('light', 'Well lit', pixels.faceLight >= 80 && pixels.faceLight <= 215, pixels.faceLight < 80 ? 'The face is dark. Face a window or add light.' : 'The face is washed out. Reduce the light.'));
    out.push(check('shadow', 'Even lighting', pixels.sideDifference < 40, 'One side of the face is much darker. Light your face from the front.'));
    out.push(check('background', 'Plain, light background', pixels.backgroundLight >= 150 && pixels.backgroundSpread < 22, 'The background is dark, busy or shadowed. Retake against a plain light wall, or change it below.'));
  }
  return out;
}

/** Things a rule asks for that this tool cannot see. */
export const CHECK_YOURSELF = [
  'Taken recently enough (usually within 6 months).',
  'No glasses, hat or headphones, unless a rule allows it.',
  'No hair across the eyes, and no red-eye.',
  'No filters or beauty effects from your camera.',
];

export function summarise(checks: readonly Check[]): string {
  const failed = checks.filter((c) => c.status === 'fail').length;
  const warned = checks.filter((c) => c.status === 'warn').length;
  if (failed) return `${failed} ${failed === 1 ? 'problem' : 'problems'} to fix${warned ? ` and ${warned} to look at` : ''}.`;
  return warned ? `${warned} ${warned === 1 ? 'thing' : 'things'} to look at.` : 'No problems found by the automatic checks.';
}

export const reportText = (specName: string, checks: readonly Check[]): string =>
  [`${specName}: ${summarise(checks)}`, ...checks.map((c) => `${c.status.toUpperCase()}: ${c.label}${c.advice ? ` — ${c.advice}` : ''}`)].join('\n');

// ---------------------------------------------------------------------------------------------
// Output sizes
// ---------------------------------------------------------------------------------------------

export const PRINT_DPI = 300;
export const mmToPx = (millimetres: number, dpi = PRINT_DPI): number => Math.round((millimetres / 25.4) * dpi);

export interface Sheet {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
}

export const SHEETS: readonly Sheet[] = [
  { id: '4x6', name: '4 × 6 in photo paper', widthMm: 152.4, heightMm: 101.6 },
  { id: '5x7', name: '5 × 7 in photo paper', widthMm: 177.8, heightMm: 127 },
  { id: 'a4', name: 'A4', widthMm: 210, heightMm: 297 },
  { id: 'letter', name: 'US Letter', widthMm: 215.9, heightMm: 279.4 },
];

export interface SheetLayout {
  widthMm: number;
  heightMm: number;
  /** Top-left corners, mm. */
  spots: Point[];
}

/** As many copies as fit, with a gap to cut along, the sheet turned whichever way holds more. */
export function layoutSheet(sheet: Pick<Sheet, 'widthMm' | 'heightMm'>, photoW: number, photoH: number, gap = 2): SheetLayout {
  const along = (space: number, size: number) => Math.max(0, Math.floor((space - gap) / (size + gap)));
  const fit = (w: number, h: number): SheetLayout => {
    const columns = along(w, photoW);
    const rows = along(h, photoH);
    const left = (w - columns * photoW - (columns - 1) * gap) / 2;
    const top = (h - rows * photoH - (rows - 1) * gap) / 2;
    const spots = Array.from({ length: columns * rows }, (_, i) => ({ x: left + (i % columns) * (photoW + gap), y: top + Math.floor(i / columns) * (photoH + gap) }));
    return { widthMm: w, heightMm: h, spots };
  };
  const as = fit(sheet.widthMm, sheet.heightMm);
  const turned = fit(sheet.heightMm, sheet.widthMm);
  return turned.spots.length > as.spots.length ? turned : as;
}

export interface SizeLimit {
  width: number;
  height: number;
  minWidth: number;
  minKB: number;
  maxKB: number;
}

export interface Fitted<T> {
  data: T;
  bytes: number;
  width: number;
  height: number;
  quality: number;
  /** Why the limit could not be met, or null when it was. */
  problem: string | null;
}

const KB = 1024;
const MIN_QUALITY = 0.35;
const MAX_QUALITY = 0.98;

/**
 * The best JPEG within a file-size limit: the highest quality that fits at full size, then smaller
 * dimensions (never below `minWidth`) if even low quality is too big.
 */
export async function fitToSize<T>(
  encode: (width: number, height: number, quality: number) => Promise<{ data: T; bytes: number }>,
  { width, height, minWidth, minKB, maxKB }: SizeLimit
): Promise<Fitted<T>> {
  const max = maxKB > 0 ? maxKB * KB : Infinity;
  const min = minKB > 0 ? minKB * KB : 0;
  let w = width;
  for (;;) {
    const h = Math.round((w / width) * height);
    const at = async (quality: number) => ({ ...(await encode(w, h, quality)), width: w, height: h, quality });
    const best = await at(MAX_QUALITY);
    if (best.bytes <= max) {
      return { ...best, problem: best.bytes < min ? `Even at the highest quality the file is under ${minKB} KB. Use a more detailed photo.` : null };
    }
    let low = MIN_QUALITY;
    let high = MAX_QUALITY;
    let found = await at(low);
    if (found.bytes <= max) {
      for (let i = 0; i < 7; i += 1) {
        const mid = (low + high) / 2;
        const trial = await at(mid);
        if (trial.bytes <= max) {
          found = trial;
          low = mid;
        } else high = mid;
      }
      return { ...found, problem: found.bytes < min ? `The closest result is under ${minKB} KB.` : null };
    }
    const smaller = Math.max(minWidth, Math.floor(w * 0.85));
    if (smaller >= w) return { ...found, problem: `The file cannot be made smaller than ${Math.ceil(found.bytes / KB)} KB at the smallest allowed size.` };
    w = smaller;
  }
}

/** Writes the print resolution into a JPEG's JFIF header, so that it prints at the right size. */
export function setJpegDpi(bytes: Uint8Array, dpi: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(bytes.length);
  out.set(bytes);
  const jfif = out.length > 18 && out[0] === 0xff && out[1] === 0xd8 && out[2] === 0xff && out[3] === 0xe0 && String.fromCharCode(...out.slice(6, 10)) === 'JFIF';
  if (!jfif) return out;
  const value = Math.max(1, Math.min(65_535, Math.round(dpi)));
  out.set([1, value >> 8, value & 255, value >> 8, value & 255], 13);
  return out;
}

/** The output limits to start from for a country, or a plain print-sized file where none are given. */
export function digitalDefaults(spec: PhotoSpec): SizeLimit {
  const d = spec.digital;
  const width = d?.widthPx ?? mmToPx(spec.widthMm);
  const height = d?.heightPx ?? mmToPx(spec.heightMm);
  return { width, height, minWidth: d?.minWidthPx ?? width, minKB: d?.minKB ?? 0, maxKB: d?.maxKB ?? 0 };
}
