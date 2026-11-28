import { test, expect } from '@playwright/test';
import { gotoTool, widget, expectCopies } from './support/toolPage';

// Covers what jsdom cannot: real layout of the SVG, the hover readout through real pointer events
// and getBoundingClientRect, drag-to-rotate, and PNG export through a real canvas.
test.describe('Map Projection Explorer', () => {
  test('draws the default Equal Earth map with land, after the outline loads', async ({ page }) => {
    await gotoTool(page, 'map-projection-explorer');
    const tool = widget(page);

    const map = tool.getByRole('img', { name: /equal earth projection/i });
    await expect(map).toBeVisible({ timeout: 10_000 });
    await expect(map.locator('path.proj-land')).toHaveAttribute('d', /^M/);
    const box = await map.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(300);
    await expect(tool.getByRole('alert')).not.toBeAttached();
  });

  test('hovering Mercator at 60°N reads an area scale of ×4', async ({ page }) => {
    await gotoTool(page, 'map-projection-explorer');
    const tool = widget(page);
    // Wait for hydration and the outline before switching projection.
    await expect(tool.getByRole('img', { name: /equal earth projection/i }).locator('path.proj-land')).toHaveAttribute('d', /^M/, { timeout: 10_000 });
    await tool.getByLabel('Projection', { exact: true }).selectOption('mercator');
    const map = tool.getByRole('img', { name: /mercator projection/i });
    await expect(map.locator('path.proj-land')).toHaveAttribute('d', /^M/);
    await map.scrollIntoViewIfNeeded();

    // Find where 0°E, 60°N is drawn, in screen pixels, from the SVG's own coordinate system.
    const target = await map.evaluate((svg) => {
      const ctm = (svg as SVGSVGElement).getScreenCTM();
      const viewBox = (svg as SVGSVGElement).viewBox.baseVal;
      if (!ctm) return null;
      // Mercator here is fitted to the viewBox width: x = centre, y from the projection formula.
      const width = viewBox.width;
      const scale = (width - 16) / (2 * Math.PI);
      const centreY = viewBox.height / 2;
      const y = centreY - scale * Math.log(Math.tan(Math.PI / 4 + (60 * Math.PI) / 360));
      const point = new DOMPoint(width / 2, y).matrixTransform(ctm);
      return [point.x, point.y];
    });
    if (!target) throw new Error('no screen transform');
    await page.mouse.move(target[0], target[1]);

    // The cursor lands on a whole pixel, a little off 60°N; instead of pinning a pixel, check the
    // readout obeys Mercator's law at whatever latitude it reports: area = 1 / cos²φ, angles 0°.
    const readout = tool.locator('.proj-readout').first();
    await expect(readout).toContainText('area ×');
    const text = (await readout.textContent()) ?? '';
    const match = /([\d.]+)°N .* · area ×([\d.]+) · angles off by up to 0\.0°/.exec(text);
    if (!match) throw new Error(`unexpected readout: ${text}`);
    const lat = Number(match[1]);
    expect(Math.abs(lat - 60)).toBeLessThan(1);
    expect(Number(match[2])).toBeCloseTo(1 / Math.cos((lat * Math.PI) / 180) ** 2, 1);
  });

  test('dragging spins the orthographic globe', async ({ page }) => {
    await gotoTool(page, 'map-projection-explorer');
    const tool = widget(page);
    // Wait for hydration and the outline before switching projection.
    await expect(tool.getByRole('img', { name: /equal earth projection/i }).locator('path.proj-land')).toHaveAttribute('d', /^M/, { timeout: 10_000 });
    await tool.getByLabel('Projection', { exact: true }).selectOption('orthographic');
    const globe = tool.getByRole('img', { name: /orthographic/i });
    await expect(globe.locator('path.proj-land')).toHaveAttribute('d', /^M/);
    await globe.scrollIntoViewIfNeeded();
    const before = await tool.getByLabel('Centre longitude').inputValue();

    const box = await globe.boundingBox();
    if (!box) throw new Error('globe has no box');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 120, box.y + box.height / 2 + 40, { steps: 6 });
    await page.mouse.up();

    await expect.poll(() => tool.getByLabel('Centre longitude').inputValue()).not.toBe(before);
  });

  test('compares two projections and copies the PROJ string', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await gotoTool(page, 'map-projection-explorer');
    const tool = widget(page);
    await expect(tool.getByRole('img', { name: /equal earth projection/i }).locator('path.proj-land')).toHaveAttribute('d', /^M/);

    await tool.getByLabel('Compare with').selectOption('robinson');
    await expect(tool.getByRole('img', { name: /robinson projection/i })).toBeVisible();

    await expectCopies(page, tool.getByRole('button', { name: /copy proj/i }), '+proj=eqearth +datum=WGS84 +units=m +no_defs');
  });

  test('downloads a PNG and draws example data', async ({ page }) => {
    await gotoTool(page, 'map-projection-explorer');
    const tool = widget(page);
    const map = tool.getByRole('img', { name: /equal earth projection/i });
    await expect(map.locator('path.proj-land')).toHaveAttribute('d', /^M/);

    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(map.locator('path.proj-overlay-line')).toHaveAttribute('d', /^M/);

    const download = page.waitForEvent('download');
    await tool.getByRole('button', { name: /download png/i }).click();
    expect((await download).suggestedFilename()).toBe('world-equal-earth.png');
    await expect(tool.getByRole('alert')).not.toBeAttached();
  });

  test('makes no request to another origin', async ({ page }) => {
    const foreign: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.protocol.startsWith('http') && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') foreign.push(request.url());
    });
    await gotoTool(page, 'map-projection-explorer');
    const tool = widget(page);
    await expect(tool.getByRole('img', { name: /equal earth projection/i }).locator('path.proj-land')).toHaveAttribute('d', /^M/);
    await tool.getByLabel('Projection', { exact: true }).selectOption('winkel-tripel');
    await expect(tool.getByRole('img', { name: /winkel tripel/i })).toBeVisible();

    expect(foreign.filter((url) => !/googlesyndication|google-analytics|googletagmanager|cloudflareinsights/.test(url))).toEqual([]);
  });
});
