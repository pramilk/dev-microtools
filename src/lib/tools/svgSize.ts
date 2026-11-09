/**
 * Reads a rendered SVG string's intrinsic pixel size from its `viewBox`/`width`/`height`
 * attributes, for building a PNG export at a target resolution. Falls back to a reasonable
 * default when neither is present, which shouldn't happen for Mermaid's own output but keeps
 * this from ever dividing by zero.
 */
export function svgIntrinsicSize(svgMarkup: string): { width: number; height: number } {
  const viewBoxMatch = /viewBox="[^"]*?\s([\d.]+)\s+([\d.]+)"/.exec(svgMarkup);
  if (viewBoxMatch) {
    const width = Number.parseFloat(viewBoxMatch[1]!);
    const height = Number.parseFloat(viewBoxMatch[2]!);
    if (width > 0 && height > 0) return { width, height };
  }

  const widthMatch = /\bwidth="([\d.]+)/.exec(svgMarkup);
  const heightMatch = /\bheight="([\d.]+)/.exec(svgMarkup);
  const width = widthMatch ? Number.parseFloat(widthMatch[1]!) : 0;
  const height = heightMatch ? Number.parseFloat(heightMatch[1]!) : 0;
  if (width > 0 && height > 0) return { width, height };

  return { width: 800, height: 600 };
}
