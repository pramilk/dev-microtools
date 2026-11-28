import type { PixelFacts } from './passportPhoto';

/**
 * Measures a finished passport crop: how the face is lit and focused, and how plain the
 * background is. Pure: reads an RGBA buffer.
 */

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

function stats(values: readonly number[]): { mean: number; spread: number } {
  if (values.length === 0) return { mean: 0, spread: 0 };
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  return { mean, spread: Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length) };
}

/** `head` is where the head is in the crop, as fractions of its width and height. */
export function measurePixels(rgba: Uint8ClampedArray, width: number, height: number, head: Box): PixelFacts {
  const light = (x: number, y: number): number => {
    const i = (y * width + x) * 4;
    return 0.299 * (rgba[i] ?? 0) + 0.587 * (rgba[i + 1] ?? 0) + 0.114 * (rgba[i + 2] ?? 0);
  };
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, Math.round(v)));
  // The middle of the head, so that hair and background stay out of the face measures.
  const left = clamp((head.x + head.width * 0.2) * width, width - 1);
  const right = clamp((head.x + head.width * 0.8) * width, width - 1);
  const top = clamp((head.y + head.height * 0.3) * height, height - 1);
  const bottom = clamp((head.y + head.height * 0.85) * height, height - 1);

  const face: number[] = [];
  const sides: [number[], number[]] = [[], []];
  const edges: number[] = [];
  for (let y = Math.max(1, top); y < Math.min(height - 1, bottom); y += 1) {
    for (let x = Math.max(1, left); x < Math.min(width - 1, right); x += 1) {
      const here = light(x, y);
      face.push(here);
      sides[x < (left + right) / 2 ? 0 : 1].push(here);
      edges.push(light(x - 1, y) + light(x + 1, y) + light(x, y - 1) + light(x, y + 1) - 4 * here);
    }
  }

  // Background: the strip above the head and the upper sides beside it.
  const background: number[] = [];
  const headLeft = (head.x - head.width * 0.25) * width;
  const headRight = (head.x + head.width * 1.25) * width;
  const headTop = (head.y - head.height * 0.08) * height;
  for (let y = 0; y < height * 0.5; y += 2) {
    for (let x = 0; x < width; x += 2) {
      if (y < headTop || x < Math.max(width * 0.06, headLeft) || x > Math.min(width * 0.94, headRight)) background.push(light(x, y));
    }
  }

  const behind = stats(background);
  return {
    faceLight: stats(face).mean,
    sideDifference: Math.abs(stats(sides[0]).mean - stats(sides[1]).mean),
    sharpness: stats(edges).spread ** 2,
    backgroundLight: behind.mean,
    backgroundSpread: behind.spread,
  };
}
