import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { layoutPage, type DocBlock, type PageContent, type PageImage, type Span } from '../../lib/tools/pdfTextExtract';
import { PdfPreview } from './PdfPreview';

/**
 * "Compare with the original": the source PDF in the browser's viewer on the left, an on-page
 * preview of what the tool produced on the right. The right-hand side is drawn from the same
 * data the download is built from, but it is an approximation — Word or a Markdown viewer will
 * differ in small ways.
 */

/** Object URL for a file or PNG bytes, revoked when it changes or the component goes away. */
function useObjectUrl(source: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!source) {
      setUrl(null);
      return;
    }
    const made = URL.createObjectURL(source);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [source]);
  return url;
}

interface CompareProps {
  file: File;
  /** What the right-hand pane is called, e.g. "Word preview". */
  resultLabel: string;
  children: ComponentChildren;
}

export function PdfCompare({ file, resultLabel, children }: CompareProps) {
  const [open, setOpen] = useState(false);
  const url = useObjectUrl(open ? file : null);
  return (
    <details class="pdf-compare" data-testid="pdf-compare" onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}>
      <summary>Compare with the original</summary>
      {open && (
        <div class="pdf-compare__grid">
          <div class="pdf-compare__col">{url ? <PdfPreview url={url} heading="Original PDF" frameTitle="Original PDF" /> : null}</div>
          <div class="pdf-compare__col">
            <div class="pdf-preview">
              <div class="pdf-preview__bar">
                <span class="field__label">{resultLabel}</span>
              </div>
              <div class="pdf-compare__result" data-testid="pdf-compare-result">
                {children}
              </div>
              <p class="field__hint">An approximation drawn in the browser — the downloaded file may differ in small ways.</p>
            </div>
          </div>
        </div>
      )}
      <style>{`
        .pdf-compare { margin-top: var(--space-2); }
        .pdf-compare > summary { cursor: pointer; font-weight: 600; }
        .pdf-compare__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr)); gap: var(--space-4); align-items: start; }
        .pdf-compare__col { min-width: 0; }
        .pdf-compare__result {
          height: 75vh; min-height: 28rem; max-height: 60rem; overflow: auto; padding: var(--space-3);
          border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface-2);
        }
        .cmp-page { position: relative; container-type: inline-size; background: #fff; color: #000; margin: 0 auto var(--space-3); box-shadow: 0 1px 4px rgb(0 0 0 / 25%); overflow: hidden; }
        .cmp-page img { position: absolute; display: block; }
        .cmp-line { position: absolute; white-space: pre; line-height: 1; }
        .cmp-flow { background: #fff; color: #000; padding: var(--space-4); font-family: Georgia, 'Times New Roman', serif; line-height: 1.45; }
        .cmp-flow img { max-width: 100%; height: auto; display: block; margin: var(--space-2) 0; }
        .cmp-flow table { border-collapse: collapse; margin: var(--space-2) 0; }
        .cmp-flow td { border: 1px solid #999; padding: 2px 6px; vertical-align: top; }
        .cmp-flow pre { background: #f3f3f3; padding: var(--space-2); overflow: auto; }
        .cmp-flow p, .cmp-flow ul, .cmp-flow ol { margin: 0 0 0.7em; }
      `}</style>
    </details>
  );
}

// ----------------------------------------------------------------------------- right-hand panes

function Spans({ spans, text }: { spans?: readonly Span[]; text: string }) {
  if (!spans || spans.length === 0) return <>{text}</>;
  return (
    <>
      {spans.map((span, i) => (
        <span key={i} style={{ fontWeight: span.bold ? 700 : undefined, fontStyle: span.italic ? 'italic' : undefined, textDecoration: span.underline ? 'underline' : undefined }}>
          {span.text}
        </span>
      ))}
    </>
  );
}

function useImageUrls(images: readonly PageImage[]): string[] {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const made = images.map((image) => URL.createObjectURL(new Blob([image.bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' })));
    setUrls(made);
    return () => made.forEach((url) => URL.revokeObjectURL(url));
  }, [images]);
  return urls;
}

type ListBlock = Extract<DocBlock, { type: 'list' }>;

function ListPreview({ block }: { block: ListBlock }) {
  const counters: number[] = [];
  return (
    <div>
      {block.items.map((item, i) => {
        const level = block.levels?.[i] ?? 0;
        counters.length = level + 1;
        counters[level] = (counters[level] ?? (level === 0 ? (block.start ?? 1) : 1) - 1) + 1;
        const marker = block.ordered ? `${counters[level]}.` : '•';
        return (
          <p key={i} style={{ paddingLeft: `${1.5 + level * 1.5}em`, textIndent: '-1.5em', margin: '0 0 0.3em' }}>
            {marker}{' '}
            <Spans spans={block.itemSpans?.[i]} text={item} />
          </p>
        );
      })}
    </div>
  );
}

/** Flowing preview of the rebuilt document — used for the editable Word layout and for Markdown. */
export function BlocksPreview({ blocks }: { blocks: readonly DocBlock[] }) {
  const images = useMemo(() => blocks.flatMap((b) => (b.type === 'image' ? [b.image] : [])), [blocks]);
  const urls = useImageUrls(images);
  let imageIndex = 0;
  return (
    <div class="cmp-flow">
      {blocks.map((block, i) => {
        switch (block.type) {
          case 'heading': {
            const Tag = `h${Math.min(6, Math.max(1, block.level))}` as 'h1';
            return <Tag key={i}>{block.text}</Tag>;
          }
          case 'paragraph':
            return (
              <p key={i}>
                <Spans spans={block.spans} text={block.text} />
              </p>
            );
          case 'list':
            return <ListPreview key={i} block={block} />;
          case 'code':
            return <pre key={i}>{block.text}</pre>;
          case 'table':
            return (
              <table key={i}>
                <tbody>
                  {block.rows.map((row, r) => (
                    <tr key={r}>
                      {row.map((cell, c) => (
                        <td key={c}>{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            );
          case 'image': {
            const src = urls[imageIndex++];
            return src ? <img key={i} src={src} alt="" /> : null;
          }
        }
      })}
    </div>
  );
}

/** Page-by-page preview of the "same as PDF" layout: drawings behind, every line at its place. */
export function FixedPagesPreview({ pages, bodyPt, includeDrawings }: { pages: readonly PageContent[]; bodyPt: number; includeDrawings: boolean }) {
  const pictures = useMemo(() => pages.map((page) => (!includeDrawings ? [] : page.background ? [page.background] : (page.images ?? []))), [pages, includeDrawings]);
  const urls = useImageUrls(useMemo(() => pictures.flat(), [pictures]));
  let urlIndex = 0;
  return (
    <>
      {pages.map((page, p) => {
        const width = page.width ?? 595;
        const height = page.height ?? 842;
        const shown = pictures[p] ?? [];
        return (
          <div key={p} class="cmp-page" style={{ aspectRatio: `${width} / ${height}` }} role="img" aria-label={`Page ${p + 1}`}>
            {shown.map((image, i) => {
              const src = urls[urlIndex++];
              return src ? (
                <img
                  key={`i${i}`}
                  src={src}
                  alt=""
                  style={{ left: `${(image.x / width) * 100}%`, top: `${((height - image.y - image.height) / height) * 100}%`, width: `${(image.width / width) * 100}%`, height: `${(image.height / height) * 100}%` }}
                />
              ) : null;
            })}
            {layoutPage(page, bodyPt).map((item, i) => (
              <span
                key={i}
                class="cmp-line"
                style={{
                  left: `${(item.x / width) * 100}%`,
                  top: `${((height - item.y - item.size * 0.8) / height) * 100}%`,
                  fontSize: `${(item.size / width) * 100}cqw`,
                  fontFamily: item.mono ? 'Consolas, monospace' : item.serif ? "Georgia, 'Times New Roman', serif" : 'Arial, sans-serif',
                }}
              >
                <Spans spans={page.background && includeDrawings ? item.spans.map((s) => ({ ...s, underline: false })) : item.spans} text={item.spans.map((s) => s.text).join('')} />
              </span>
            ))}
          </div>
        );
      })}
    </>
  );
}
