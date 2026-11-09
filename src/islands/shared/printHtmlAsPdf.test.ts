import { describe, it, expect, vi, afterEach } from 'vitest';
import { forPrint, printHtmlAsPdf } from './printHtmlAsPdf';

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('printHtmlAsPdf', () => {
  it('puts the document in a hidden, script-less iframe, prints it once loaded, then removes it', () => {
    vi.useFakeTimers();
    printHtmlAsPdf('<p>hello</p>');
    const iframe = document.querySelector('iframe');
    if (!iframe) throw new Error('no iframe');
    expect(iframe.getAttribute('sandbox')).toBe('allow-same-origin allow-modals');
    expect(iframe.getAttribute('aria-hidden')).toBe('true');
    expect(iframe.srcdoc).toBe('<p>hello</p>');

    const print = vi.fn();
    Object.defineProperty(iframe, 'contentWindow', { value: { focus: vi.fn(), print } });
    iframe.onload?.(new Event('load'));
    expect(print).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('still removes the frame if printing throws', () => {
    vi.useFakeTimers();
    printHtmlAsPdf('<p>x</p>');
    const iframe = document.querySelector('iframe');
    if (!iframe) throw new Error('no iframe');
    Object.defineProperty(iframe, 'contentWindow', {
      value: {
        focus: vi.fn(),
        print: () => {
          throw new Error('blocked');
        },
      },
    });
    expect(() => iframe.onload?.(new Event('load'))).toThrow('blocked');
    vi.advanceTimersByTime(1000);
    expect(document.querySelector('iframe')).toBeNull();
  });
});

describe('forPrint', () => {
  it('adds print rules and a title inside the head', () => {
    const out = forPrint('<html><head><meta charset="utf-8"></head><body>x</body></html>', 'My <doc>');
    expect(out).toContain('<title>My doc</title>');
    expect(out).toContain('@media print');
    expect(out.indexOf('@media print')).toBeLessThan(out.indexOf('</head>'));
  });

  it('works on a fragment without a head', () => {
    expect(forPrint('<p>x</p>', 't').endsWith('<p>x</p>')).toBe(true);
  });
});
