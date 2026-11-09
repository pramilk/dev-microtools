/**
 * Opens the browser's print dialog for an HTML document held in a hidden iframe, so the visitor
 * can choose "Save as PDF". There is deliberately no PDF library behind this: the browser
 * already has a print-to-PDF pipeline, and a client-side PDF generator would cost far more than
 * this site's dependency budget allows for a convenience (same approach as the Mermaid export).
 *
 * The frame is sandboxed with scripts disabled, so even unexpected markup cannot run code; only
 * `allow-same-origin` (so this page may call `print()` on it) and `allow-modals` (so printing is
 * permitted) are granted.
 */
export function printHtmlAsPdf(documentHtml: string): void {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('sandbox', 'allow-same-origin allow-modals');

  const cleanup = () => {
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
  };

  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      // Gives the dialog time to open before the source document disappears — some browsers
      // cancel an in-flight print job the moment its document is torn down.
      setTimeout(cleanup, 1000);
    }
  };

  document.body.appendChild(iframe);
  iframe.srcdoc = documentHtml;
}

/** Adds print-friendly rules (white page, sensible margins, no orphaned headings) to a preview document. */
export function forPrint(previewDocument: string, title: string): string {
  const safeTitle = title.replace(/[<>&"]/g, '');
  const rules = `<title>${safeTitle}</title><style>
    @page { margin: 18mm; }
    @media print {
      body { background: #fff !important; color: #000 !important; padding: 0 !important; }
      h1, h2, h3, h4, h5, h6 { break-after: avoid; }
      pre, blockquote, table, img { break-inside: avoid; }
      a { color: inherit; }
    }
  </style>`;
  return previewDocument.includes('</head>') ? previewDocument.replace('</head>', `${rules}</head>`) : `${rules}${previewDocument}`;
}
