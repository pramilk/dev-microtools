import { describe, it, expect } from 'vitest';
import {
  type FaceFacts,
  NO_ADJUST,
  PHOTO_SPECS,
  SHEETS,
  covers,
  digitalDefaults,
  faceFacts,
  fitToSize,
  frameFor,
  layoutSheet,
  mmToPx,
  reportText,
  runChecks,
  setJpegDpi,
  summarise,
} from './passportPhoto';
import { measurePixels } from './passportPixels';

const FACE: FaceFacts = { eyes: [{ x: 450, y: 500 }, { x: 550, y: 500 }], chin: { x: 500, y: 640 }, yaw: 0, pitch: 0, blink: 0.1, lookAway: 0.2, mouthOpen: 0.02, smile: 0.1 };
const PIXELS = { faceLight: 140, sideDifference: 10, sharpness: 120, backgroundLight: 220, backgroundSpread: 6 };

describe('the country list', () => {
  it('has unique ids, sensible sizes and a source for every entry', () => {
    expect(new Set(PHOTO_SPECS.map((s) => s.id)).size).toBe(PHOTO_SPECS.length);
    for (const spec of PHOTO_SPECS) {
      expect(spec.widthMm, spec.id).toBeGreaterThan(20);
      expect(spec.sources.length, spec.id).toBeGreaterThan(0);
      for (const source of spec.sources) expect(source.url).toMatch(/^https:\/\//);
      if (spec.head) {
        expect(spec.head.min, spec.id).toBeLessThan(spec.head.max);
        expect(spec.head.max, spec.id).toBeLessThan(0.9);
      }
    }
  });

  it('starts digital limits from the preset, else from the print size', () => {
    const india = PHOTO_SPECS.find((s) => s.id === 'in-passport');
    const japan = PHOTO_SPECS.find((s) => s.id === 'jp-passport');
    if (!india || !japan) throw new Error('missing preset');
    expect(digitalDefaults(india)).toEqual({ width: 630, height: 810, minWidth: 630, minKB: 0, maxKB: 250 });
    expect(digitalDefaults(japan)).toEqual({ width: mmToPx(35), height: mmToPx(45), minWidth: mmToPx(35), minKB: 0, maxKB: 0 });
  });
});

describe('framing', () => {
  const head = { min: 0.7, max: 0.8 };

  it('sizes the head, centres the face and levels the eyes', () => {
    const frame = frameFor(FACE, 35 / 45, head);
    expect(frame.headPx / frame.height).toBeCloseTo(0.75, 5);
    expect(frame.width / frame.height).toBeCloseTo(35 / 45, 5);
    expect(frame.x + frame.width / 2).toBeCloseTo(500, 5);
    expect(frame.crownY).toBeGreaterThan(frame.y);
    expect(frame.angle).toBeCloseTo(0, 5);
    const tilted = frameFor({ ...FACE, eyes: [{ x: 450, y: 490 }, { x: 550, y: 510 }] }, 1, head);
    expect(tilted.angle).toBeCloseTo(-11.3, 1);
  });

  it('follows the adjustments', () => {
    const base = frameFor(FACE, 1, head);
    expect(frameFor(FACE, 1, head, { ...NO_ADJUST, zoom: 2 }).height).toBeCloseTo(base.height / 2, 5);
    expect(frameFor(FACE, 1, head, { ...NO_ADJUST, dx: 0.1 }).x).toBeLessThan(base.x);
    expect(frameFor(FACE, 1, head, { ...NO_ADJUST, crown: 0.2 }).headPx).toBeGreaterThan(base.headPx);
    expect(frameFor(FACE, 1, null).height).toBeGreaterThan(0);
  });

  it('says whether the photo reaches every edge', () => {
    const frame = frameFor(FACE, 1, head);
    expect(covers(frame, 1000, 1000)).toBe(true);
    expect(covers(frame, 520, 1000)).toBe(false);
  });

  it('turns model output into facts', () => {
    const points = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
    points[33] = points[133] = { x: 0.4, y: 0.4 };
    points[362] = points[263] = { x: 0.6, y: 0.4 };
    points[152] = { x: 0.5, y: 0.8 };
    const facts = faceFacts(points, new Map([['jawOpen', 0.7], ['eyeBlinkRight', 0.9]]), null, 100, 200);
    expect(facts?.eyes).toEqual([{ x: 40, y: 80 }, { x: 60, y: 80 }]);
    expect(facts?.chin).toEqual({ x: 50, y: 160 });
    expect(facts).toMatchObject({ yaw: 0, mouthOpen: 0.7, blink: 0.9, smile: 0 });
    expect(faceFacts([], new Map(), null, 100, 100)).toBeNull();
  });
});

describe('checks', () => {
  const head = { min: 0.7, max: 0.8 };
  const input = { faces: 1, face: FACE, frame: frameFor(FACE, 35 / 45, head), head, pixels: PIXELS, imageWidth: 2000, imageHeight: 2000, outputHeight: 150 };
  const status = (checks: ReturnType<typeof runChecks>, id: string) => checks.find((c) => c.id === id)?.status;

  it('passes a good photo', () => {
    const checks = runChecks(input);
    expect(checks.filter((c) => c.status !== 'pass')).toEqual([]);
    expect(summarise(checks)).toBe('No problems found by the automatic checks.');
  });

  it('reports what is wrong, with advice', () => {
    const face = { ...FACE, yaw: 25, blink: 0.9, mouthOpen: 0.6, smile: 0.8 };
    const checks = runChecks({ ...input, faces: 2, face, frame: frameFor(face, 35 / 45, head, { ...NO_ADJUST, zoom: 0.7 }), pixels: { ...PIXELS, faceLight: 40, sharpness: 3, backgroundSpread: 60 } });
    for (const id of ['one-face', 'head-size', 'facing', 'eyes-open', 'mouth']) expect(status(checks, id), id).toBe('fail');
    for (const id of ['expression', 'light', 'sharp', 'background']) expect(status(checks, id), id).toBe('warn');
    expect(summarise(checks)).toMatch(/^\d problems to fix/);
    expect(reportText('Test', checks)).toContain('FAIL: Mouth closed — Close your mouth.');
  });

  it('says when there is no face', () => {
    expect(runChecks({ ...input, faces: 0, face: null, frame: null })).toEqual([expect.objectContaining({ id: 'face', status: 'fail' })]);
  });
});

describe('measurePixels', () => {
  const image = (w: number, h: number, shade: (x: number, y: number) => number) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) data.set([shade(x, y), shade(x, y), shade(x, y), 255], (y * w + x) * 4);
    return data;
  };
  const head = { x: 0.25, y: 0.15, width: 0.5, height: 0.6 };

  it('measures an even picture as plain, flat and unshadowed', () => {
    const facts = measurePixels(image(80, 100, () => 200), 80, 100, head);
    expect(facts.faceLight).toBeCloseTo(200, 0);
    expect(facts).toMatchObject({ sideDifference: expect.closeTo(0, 5), backgroundSpread: expect.closeTo(0, 3) });
    expect(facts.sharpness).toBeCloseTo(0, 5);
  });

  it('notices a shadowed side and detail', () => {
    expect(measurePixels(image(80, 100, (x) => (x < 40 ? 60 : 200)), 80, 100, head).sideDifference).toBeGreaterThan(100);
    expect(measurePixels(image(80, 100, (x, y) => ((x + y) % 2 ? 40 : 220)), 80, 100, head).sharpness).toBeGreaterThan(1000);
  });

  it('copes with an empty head box', () => {
    expect(measurePixels(image(4, 4, () => 10), 4, 4, { x: 0, y: 0, width: 0, height: 0 }).faceLight).toBe(0);
  });
});

describe('print sheets', () => {
  const four = SHEETS.find((s) => s.id === '4x6');

  it('fits copies without overlap or overflow', () => {
    if (!four) throw new Error('no sheet');
    const layout = layoutSheet(four, 35, 45);
    expect(layout.spots.length).toBeGreaterThanOrEqual(6);
    for (const spot of layout.spots) {
      expect(spot.x).toBeGreaterThanOrEqual(0);
      expect(spot.x + 35).toBeLessThanOrEqual(layout.widthMm);
      expect(spot.y + 45).toBeLessThanOrEqual(layout.heightMm);
    }
    expect(layoutSheet(four, 51, 51).spots).toHaveLength(2);
    const five = SHEETS.find((s) => s.id === '5x7');
    if (!five) throw new Error('no 5x7 sheet');
    expect(layoutSheet(five, 35, 45).spots.length).toBeGreaterThan(layout.spots.length);
    expect(layoutSheet(five, 51, 51).spots).toHaveLength(6);
  });

  it('holds none of a photo bigger than the paper', () => {
    expect(layoutSheet({ widthMm: 100, heightMm: 100 }, 200, 200).spots).toHaveLength(0);
  });
});

describe('fitToSize', () => {
  // A stand-in encoder: the file grows with area and quality.
  const encode = async (w: number, h: number, q: number) => ({ data: `${w}x${h}@${q}`, bytes: Math.round(w * h * q) });

  it('keeps full size and top quality when there is no limit', async () => {
    const result = await fitToSize(encode, { width: 600, height: 600, minWidth: 600, minKB: 0, maxKB: 0 });
    expect(result).toMatchObject({ width: 600, quality: 0.98, problem: null });
  });

  it('lowers quality first, then size', async () => {
    const quality = await fitToSize(encode, { width: 600, height: 600, minWidth: 300, minKB: 0, maxKB: 250 });
    expect(quality.width).toBe(600);
    expect(quality.bytes).toBeLessThanOrEqual(250 * 1024);
    expect(quality.bytes).toBeGreaterThan(240 * 1024);
    const smaller = await fitToSize(encode, { width: 600, height: 600, minWidth: 100, minKB: 0, maxKB: 40 });
    expect(smaller.width).toBeLessThan(600);
    expect(smaller.bytes).toBeLessThanOrEqual(40 * 1024);
    expect(smaller.problem).toBeNull();
  });

  it('says when a limit cannot be met', async () => {
    expect((await fitToSize(encode, { width: 600, height: 600, minWidth: 600, minKB: 0, maxKB: 10 })).problem).toMatch(/cannot be made smaller/);
    expect((await fitToSize(encode, { width: 100, height: 100, minWidth: 100, minKB: 200, maxKB: 0 })).problem).toMatch(/under 200 KB/);
  });
});

describe('setJpegDpi', () => {
  const jfif = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);

  it('writes dots per inch into the header without changing the original', () => {
    const out = setJpegDpi(jfif, 300);
    expect([...out.slice(13, 18)]).toEqual([1, 1, 44, 1, 44]);
    expect(jfif[13]).toBe(0);
  });

  it('leaves anything else alone', () => {
    expect([...setJpegDpi(new Uint8Array([1, 2, 3]), 300)]).toEqual([1, 2, 3]);
    expect(setJpegDpi(new Uint8Array(), 300)).toHaveLength(0);
  });
});
