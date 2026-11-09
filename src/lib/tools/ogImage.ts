import { type ToolResult, ok, err } from './result';

/**
 * Social-card ("Open Graph") image generator. Pure logic: size presets, background themes,
 * text measuring / wrapping / fitting, and an SVG builder. The SVG is the source of truth; the
 * island rasterises it to PNG through the browser's canvas, the same way Code to Image does.
 * Fonts are system font stacks only — a web font would have to be fetched and embedded in the
 * SVG for the PNG export to match the preview, which is not worth the weight here.
 */

// ------------------------------------------------------------------------ presets

export interface OgSizePreset {
  id: string;
  label: string;
  width: number;
  height: number;
  /** Platform note shown as the control's tooltip. */
  note: string;
}

export const OG_SIZES: readonly OgSizePreset[] = [
  { id: 'og', label: 'Open Graph — 1200×630', width: 1200, height: 630, note: 'Facebook, LinkedIn, Slack, Discord, iMessage and most link previews' },
  { id: 'twitter', label: 'X / Twitter large card — 1200×600', width: 1200, height: 600, note: 'twitter:card summary_large_image (2:1)' },
  { id: 'github', label: 'GitHub social preview — 1280×640', width: 1280, height: 640, note: 'Repository settings → Social preview (2:1)' },
  { id: 'square', label: 'Square — 1080×1080', width: 1080, height: 1080, note: 'Instagram and other square feeds' },
];

export type OgSizeId = (typeof OG_SIZES)[number]['id'];

export interface OgTheme {
  id: string;
  label: string;
  /** Gradient stops, top-left to bottom-right. Equal values give a flat colour. */
  from: string;
  to: string;
  /** Headline colour. */
  text: string;
  /** Badge fill and footer accent bar. */
  accent: string;
  /** Text colour on top of `accent`. */
  onAccent: string;
}

// Every pairing is checked in the unit tests for a WCAG contrast of at least 4.5:1 (headline
// on both gradient stops, badge text on its fill) — a card with unreadable text is a bug.
export const OG_THEMES: readonly OgTheme[] = [
  { id: 'midnight', label: 'Midnight', from: '#0f172a', to: '#1e293b', text: '#f8fafc', accent: '#38bdf8', onAccent: '#0f172a' },
  { id: 'ocean', label: 'Ocean', from: '#0c4a6e', to: '#1e3a8a', text: '#ffffff', accent: '#7dd3fc', onAccent: '#0c4a6e' },
  { id: 'forest', label: 'Forest', from: '#064e3b', to: '#14532d', text: '#f0fdf4', accent: '#86efac', onAccent: '#052e16' },
  { id: 'wine', label: 'Wine', from: '#4c0519', to: '#581c87', text: '#fff1f2', accent: '#fda4af', onAccent: '#4c0519' },
  { id: 'paper', label: 'Paper', from: '#ffffff', to: '#f1f5f9', text: '#0f172a', accent: '#2563eb', onAccent: '#ffffff' },
  { id: 'sand', label: 'Sand', from: '#fef3c7', to: '#fde68a', text: '#1c1917', accent: '#92400e', onAccent: '#ffffff' },
];

export type OgThemeId = (typeof OG_THEMES)[number]['id'];

export const OG_FONTS = [
  { id: 'sans', label: 'Sans-serif', stack: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif", width: 0.54 },
  { id: 'serif', label: 'Serif', stack: "Georgia, 'Times New Roman', 'Liberation Serif', serif", width: 0.5 },
  { id: 'mono', label: 'Monospace', stack: "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace", width: 0.6 },
] as const;

export type OgFontId = (typeof OG_FONTS)[number]['id'];
export type OgAlign = 'left' | 'center';
export type OgPattern = 'none' | 'grid' | 'dots';

export const OG_PATTERNS: readonly { id: OgPattern; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'grid', label: 'Grid' },
  { id: 'dots', label: 'Dots' },
];

export interface OgImageOptions {
  size: OgSizeId;
  theme: OgThemeId;
  font: OgFontId;
  align: OgAlign;
  pattern: OgPattern;
  title: string;
  subtitle: string;
  /** Small pill above the title, e.g. "Blog" or "v2.0". */
  badge: string;
  /** Bottom-left brand / site name. */
  brand: string;
  /** Bottom-right URL or handle. */
  url: string;
}

export const DEFAULT_OG_OPTIONS: OgImageOptions = {
  size: 'og',
  theme: 'midnight',
  font: 'sans',
  align: 'left',
  pattern: 'grid',
  title: '',
  subtitle: '',
  badge: '',
  brand: '',
  url: '',
};

export const OG_EXAMPLE: OgImageOptions = {
  ...DEFAULT_OG_OPTIONS,
  title: 'How we cut our build times by 70%',
  subtitle: 'A practical look at caching, parallelism and the one config flag that mattered.',
  badge: 'Engineering',
  brand: 'Acme Engineering Blog',
  url: 'acme.dev/blog',
};

export const MAX_TITLE_LENGTH = 200;
export const MAX_SUBTITLE_LENGTH = 300;
export const MAX_SHORT_LENGTH = 60;

const byId = <T extends { id: string }>(list: readonly T[], id: string): T | undefined => list.find((item) => item.id === id);

export const sizeById = (id: string): OgSizePreset | undefined => byId(OG_SIZES, id);
export const themeById = (id: string): OgTheme | undefined => byId(OG_THEMES, id);
export const isOgSize = (value: unknown): value is OgSizeId => typeof value === 'string' && !!sizeById(value);
export const isOgTheme = (value: unknown): value is OgThemeId => typeof value === 'string' && !!themeById(value);
export const isOgFont = (value: unknown): value is OgFontId => OG_FONTS.some((font) => font.id === value);
export const isOgAlign = (value: unknown): value is OgAlign => value === 'left' || value === 'center';
export const isOgPattern = (value: unknown): value is OgPattern => OG_PATTERNS.some((pattern) => pattern.id === value);

// ------------------------------------------------------------------------- measuring

/** Width in px of `text` at `fontSize`. Injectable so the island can supply canvas metrics. */
export type TextMeasure = (text: string, fontSize: number, bold: boolean) => number;

const NARROW = /[iIl1.,:;'"`|!()[\]{}\s]/;
const WIDE = /[ᄀ-ᇿ⺀-鿿가-힯豈-﫿＀-￯\u{1f300}-\u{1faff}]/u;

/**
 * Estimates text width without a canvas: CJK and emoji are full-width, narrow glyphs are about
 * half an average letter, capitals and digits are a little wider. Good enough to wrap a headline
 * across a 1200px card; the island passes real canvas metrics when it has them.
 */
export function estimateTextWidth(text: string, fontSize: number, bold: boolean, averageEm = 0.54): number {
  let em = 0;
  for (const char of text) {
    if (WIDE.test(char)) em += 1;
    else if (NARROW.test(char)) em += averageEm * 0.55;
    else if (/[A-Z0-9]/.test(char)) em += averageEm * 1.18;
    else if (/[mwMW]/.test(char)) em += averageEm * 1.5;
    else em += averageEm;
  }
  return em * fontSize * (bold ? 1.06 : 1);
}

/**
 * Greedy word wrap. Explicit newlines are honoured; a single word wider than the line is
 * broken by character so a long URL or a CJK sentence (no spaces) still wraps.
 */
export function wrapText(text: string, maxWidth: number, fontSize: number, bold: boolean, measure: TextMeasure): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.split(/[ \t]+/).filter((word) => word !== '');
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = '';
    const flush = () => {
      if (current !== '') lines.push(current);
      current = '';
    };
    for (const word of words) {
      const candidate = current === '' ? word : `${current} ${word}`;
      if (measure(candidate, fontSize, bold) <= maxWidth) {
        current = candidate;
        continue;
      }
      flush();
      if (measure(word, fontSize, bold) <= maxWidth) {
        current = word;
        continue;
      }
      // Too long on its own: break by character.
      let piece = '';
      for (const char of word) {
        if (piece !== '' && measure(piece + char, fontSize, bold) > maxWidth) {
          lines.push(piece);
          piece = '';
        }
        piece += char;
      }
      current = piece;
    }
    flush();
  }
  return lines;
}

/** Trims the last kept line and appends an ellipsis, so overflow is visible rather than silent. */
function truncateLines(lines: string[], maxLines: number, maxWidth: number, fontSize: number, bold: boolean, measure: TextMeasure): string[] {
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = `${kept[maxLines - 1]!.replace(/[\s.,;:]+$/, '')}…`;
  while (last.length > 1 && measure(last, fontSize, bold) > maxWidth) {
    last = `${[...last.slice(0, -1)].slice(0, -1).join('').replace(/[\s.,;:]+$/, '')}…`;
  }
  kept[maxLines - 1] = last;
  return kept;
}

export interface FittedText {
  lines: string[];
  fontSize: number;
  truncated: boolean;
}

/** Largest font size (stepping down from `start`) at which `text` fits within `maxLines`. */
export function fitText(
  text: string,
  maxWidth: number,
  start: number,
  min: number,
  maxLines: number,
  bold: boolean,
  measure: TextMeasure
): FittedText {
  for (let size = start; size >= min; size -= 2) {
    const lines = wrapText(text, maxWidth, size, bold, measure);
    if (lines.length <= maxLines) return { lines, fontSize: size, truncated: false };
  }
  const lines = wrapText(text, maxWidth, min, bold, measure);
  return { lines: truncateLines(lines, maxLines, maxWidth, min, bold, measure), fontSize: min, truncated: lines.length > maxLines };
}

// ------------------------------------------------------------------------- validation

export function validateOgOptions(options: OgImageOptions): ToolResult<OgImageOptions> {
  if (options.title.trim() === '') return err('Enter a title for the card.');
  if (options.title.length > MAX_TITLE_LENGTH) {
    return err(`Title is too long (${options.title.length} characters, limit ${MAX_TITLE_LENGTH}). Cards read best with a short headline.`);
  }
  if (options.subtitle.length > MAX_SUBTITLE_LENGTH) {
    return err(`Subtitle is too long (${options.subtitle.length} characters, limit ${MAX_SUBTITLE_LENGTH}).`);
  }
  for (const [label, value] of [['Badge', options.badge], ['Brand', options.brand], ['URL', options.url]] as const) {
    if (value.length > MAX_SHORT_LENGTH) return err(`${label} is too long (${value.length} characters, limit ${MAX_SHORT_LENGTH}).`);
  }
  return ok(options);
}

// ------------------------------------------------------------------------------ SVG

/** Escapes text for XML and drops control characters that are illegal in XML 1.0. */
export function escapeXml(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface OgImage {
  svg: string;
  width: number;
  height: number;
  /** True if the title or subtitle did not fit and was shortened with an ellipsis. */
  truncated: boolean;
}

export function buildOgImage(options: OgImageOptions, measureOverride?: TextMeasure): ToolResult<OgImage> {
  const validated = validateOgOptions(options);
  if (!validated.ok) return validated;

  const size = sizeById(options.size) ?? OG_SIZES[0]!;
  const theme = themeById(options.theme) ?? OG_THEMES[0]!;
  const font = OG_FONTS.find((f) => f.id === options.font) ?? OG_FONTS[0]!;
  const measure: TextMeasure = measureOverride ?? ((text, fontSize, bold) => estimateTextWidth(text, fontSize, bold, font.width));

  const { width, height } = size;
  const pad = Math.round(Math.min(width, height) * 0.095);
  const centered = options.align === 'center';
  const textX = centered ? width / 2 : pad;
  const anchor = centered ? 'middle' : 'start';
  const maxTextWidth = width - pad * 2;

  const square = height > width * 0.8;
  const title = fitText(options.title.trim(), maxTextWidth, Math.round(height * (square ? 0.085 : 0.125)), Math.round(height * 0.05), square ? 6 : 4, true, measure);

  const subtitleText = options.subtitle.trim();
  const subtitleStart = Math.max(22, Math.round(title.fontSize * 0.42));
  const subtitle =
    subtitleText === ''
      ? null
      : fitText(subtitleText, maxTextWidth, subtitleStart, Math.max(18, Math.round(subtitleStart * 0.75)), 3, false, measure);

  const badgeText = options.badge.trim();
  const brandText = options.brand.trim();
  const urlText = options.url.trim();

  const titleLine = Math.round(title.fontSize * 1.16);
  const subtitleLine = subtitle ? Math.round(subtitle.fontSize * 1.4) : 0;
  const badgeSize = Math.round(height * 0.04);
  const badgeBox = badgeText ? Math.round(badgeSize * 2.1) : 0;
  const gapBadge = badgeText ? Math.round(height * 0.04) : 0;
  const gapSubtitle = subtitle ? Math.round(height * 0.035) : 0;
  const blockHeight =
    badgeBox + gapBadge + title.lines.length * titleLine + gapSubtitle + (subtitle ? subtitle.lines.length * subtitleLine : 0);

  const footerSize = Math.round(height * 0.042);
  const hasFooter = brandText !== '' || urlText !== '';
  const footerReserve = hasFooter ? footerSize * 2.2 : 0;
  const top = Math.max(pad, Math.round((height - footerReserve - blockHeight) / 2));

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${escapeXml(font.stack)}">`
  );
  parts.push(
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${theme.from}"/><stop offset="1" stop-color="${theme.to}"/></linearGradient>`
  );
  if (options.pattern === 'grid') {
    parts.push(`<pattern id="pat" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="${theme.text}" stroke-opacity="0.07" stroke-width="1"/></pattern>`);
  } else if (options.pattern === 'dots') {
    parts.push(`<pattern id="pat" width="32" height="32" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.6" fill="${theme.text}" fill-opacity="0.12"/></pattern>`);
  }
  parts.push('</defs>');
  parts.push(`<rect width="${width}" height="${height}" fill="url(#bg)"/>`);
  if (options.pattern !== 'none') parts.push(`<rect width="${width}" height="${height}" fill="url(#pat)"/>`);

  let y = top;
  if (badgeText) {
    const badgeWidth = Math.round(measure(badgeText, badgeSize, true) + badgeSize * 1.6);
    const bx = centered ? Math.round((width - badgeWidth) / 2) : pad;
    parts.push(`<rect x="${bx}" y="${y}" width="${badgeWidth}" height="${badgeBox}" rx="${badgeBox / 2}" fill="${theme.accent}"/>`);
    parts.push(
      `<text x="${bx + badgeWidth / 2}" y="${y + badgeBox / 2 + badgeSize * 0.35}" font-size="${badgeSize}" font-weight="700" text-anchor="middle" fill="${theme.onAccent}">${escapeXml(badgeText)}</text>`
    );
    y += badgeBox + gapBadge;
  }

  title.lines.forEach((line, index) => {
    parts.push(
      `<text x="${textX}" y="${y + Math.round(title.fontSize * 0.88) + index * titleLine}" font-size="${title.fontSize}" font-weight="700" text-anchor="${anchor}" fill="${theme.text}">${escapeXml(line)}</text>`
    );
  });
  y += title.lines.length * titleLine + gapSubtitle;

  if (subtitle) {
    subtitle.lines.forEach((line, index) => {
      parts.push(
        `<text x="${textX}" y="${y + Math.round(subtitle.fontSize * 0.95) + index * subtitleLine}" font-size="${subtitle.fontSize}" text-anchor="${anchor}" fill="${theme.text}" fill-opacity="0.82">${escapeXml(line)}</text>`
      );
    });
  }

  if (hasFooter) {
    const baseline = height - pad + Math.round(footerSize * 0.2);
    const barY = baseline - footerSize * 1.05;
    parts.push(`<rect x="${pad}" y="${barY - footerSize * 0.9}" width="${width - pad * 2}" height="2" fill="${theme.text}" fill-opacity="0.18"/>`);
    if (brandText) {
      parts.push(`<rect x="${pad}" y="${barY + footerSize * 0.2}" width="6" height="${footerSize}" rx="3" fill="${theme.accent}"/>`);
      parts.push(
        `<text x="${pad + 20}" y="${baseline}" font-size="${footerSize}" font-weight="700" fill="${theme.text}">${escapeXml(brandText)}</text>`
      );
    }
    if (urlText) {
      parts.push(
        `<text x="${width - pad}" y="${baseline}" font-size="${footerSize}" text-anchor="end" fill="${theme.text}" fill-opacity="0.75">${escapeXml(urlText)}</text>`
      );
    }
  }

  parts.push('</svg>');
  return ok({ svg: parts.join(''), width, height, truncated: title.truncated || (subtitle?.truncated ?? false) });
}

// ------------------------------------------------------------------- helper outputs

const escapeAttr = (value: string): string => escapeXml(value).replace(/'/g, '&#39;');

/** The meta tags that make a platform pick the image up. The image URL is a placeholder: the
 *  PNG has to be hosted somewhere before a crawler can fetch it. */
export function buildMetaTags(options: OgImageOptions, imageUrl = 'https://example.com/og-image.png'): string {
  const size = sizeById(options.size) ?? OG_SIZES[0]!;
  const lines = [
    `<meta property="og:title" content="${escapeAttr(options.title.trim())}">`,
    ...(options.subtitle.trim() ? [`<meta property="og:description" content="${escapeAttr(options.subtitle.trim())}">`] : []),
    `<meta property="og:image" content="${escapeAttr(imageUrl)}">`,
    `<meta property="og:image:width" content="${size.width}">`,
    `<meta property="og:image:height" content="${size.height}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:image" content="${escapeAttr(imageUrl)}">`,
  ];
  return lines.join('\n');
}

/** A safe download file name derived from the title. */
export function ogFilenameStem(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug === '' ? 'og-image' : `og-${slug}`;
}

/** WCAG relative-luminance contrast ratio between two `#rrggbb` colours. */
export function contrastRatio(a: string, b: string): number {
  const luminance = (hex: string): number => {
    const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255);
    const [r, g, bl] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}
