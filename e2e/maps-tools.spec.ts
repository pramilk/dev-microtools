import { test, expect, type Page } from '@playwright/test';
import { gotoTool, widget, expectCopies } from './support/toolPage';
import { geotaggedJpeg } from '../src/lib/tools/photoFixtures';

// Smoke tests for the four map tools added together: hydration, the lazily loaded data
// (proj4, country outlines), real pointer interaction, and no requests to other origins.

const watchForeign = (page: Page): string[] => {
  const foreign: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith('http') && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') foreign.push(request.url());
  });
  return foreign;
};
const thirdParty = (urls: string[]) => urls.filter((url) => !/googlesyndication|google-analytics|googletagmanager|cloudflareinsights/.test(url));

test.describe('Coordinate Converter', () => {
  test('converts the example to British National Grid and copies the result', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const foreign = watchForeign(page);
    await gotoTool(page, 'coordinate-converter');
    const tool = widget(page);
    const output = tool.getByLabel('Converted coordinates');
    await expect(output).toContainText('Big Ben: 530268.085, 179643.897', { timeout: 10_000 });
    await expect(tool.getByRole('region', { name: 'Every point' })).toContainText('30UXC9956609431');
    await expect(tool.locator('.geo-map__svg path.geo-point').first()).toBeAttached();

    await tool.getByLabel('To coordinate system').selectOption('EPSG:3857');
    await expect(output).toContainText('Big Ben: -13873');
    await expectCopies(page, tool.locator('.field__label').filter({ hasText: 'Result in EPSG:3857' }).getByRole('button', { name: /copy/i }), /^Big Ben: -13873/);
    expect(thirdParty(foreign)).toEqual([]);
  });
});

test.describe('Distance & Bearing Calculator', () => {
  test('measures the example, and clicking the map adds a point', async ({ page }) => {
    const foreign = watchForeign(page);
    await gotoTool(page, 'distance-bearing-calculator');
    const tool = widget(page);
    await expect(tool.getByLabel('Distance and bearing')).toContainText('5,554.9 km');

    const map = tool.locator('.geo-map__svg');
    await map.scrollIntoViewIfNeeded();
    const box = await map.boundingBox();
    if (!box) throw new Error('map has no box');
    await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.6);
    await expect(tool.getByRole('region', { name: 'Route' })).toContainText('2 legs');
    await expect(tool.getByLabel(/points, one per line/i)).toHaveValue(/\n-?\d+\.\d{5}, -?\d+\.\d{5}$/);

    // Drag the New York stop: its line is rewritten in place, keeping its name.
    const textarea = tool.getByLabel(/points, one per line/i);
    const before = await textarea.inputValue();
    const dot = await map.locator('path.geo-point').nth(1).boundingBox();
    if (!dot) throw new Error('stop has no box');
    const x = dot.x + dot.width / 2;
    const y = dot.y + dot.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 30, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => textarea.inputValue()).not.toBe(before);
    expect((await textarea.inputValue()).split('\n')[1]).toMatch(/^New York JFK: \d+\.\d{5}, -\d+\.\d{5}$/);
    expect(thirdParty(foreign)).toEqual([]);
  });
});

test.describe('Choropleth Map Maker', () => {
  test('draws the example, shows a value on hover and downloads a PNG', async ({ page }) => {
    const foreign = watchForeign(page);
    await gotoTool(page, 'choropleth-map-maker');
    const tool = widget(page);
    const map = tool.getByRole('img', { name: /choropleth map/i });
    await expect(map).toBeVisible({ timeout: 10_000 });
    await expect(map.locator('.chor-country:not(.chor-country--missing)')).toHaveCount(66);

    await map.scrollIntoViewIfNeeded();
    const brazil = map.locator('[data-id="076"]');
    const box = await brazil.boundingBox();
    if (!box) throw new Error('Brazil has no box');
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.4);
    await expect(tool.getByRole('tooltip')).toContainText('Brazil');
    await expect(tool.getByRole('tooltip')).toContainText('216 Millions of people');

    const download = page.waitForEvent('download');
    await tool.getByRole('button', { name: /download png/i }).click();
    expect((await download).suggestedFilename()).toBe('choropleth-map.png');
    await expect(tool.getByRole('alert')).not.toBeAttached();
    expect(thirdParty(foreign)).toEqual([]);
  });
});

test.describe('Country Size Comparison', () => {
  test('hover names a country, click adds it, and dragging Greenland north makes it bigger', async ({ page }) => {
    const foreign = watchForeign(page);
    await gotoTool(page, 'country-size-comparison');
    const tool = widget(page);
    const map = tool.getByRole('img', { name: /mercator projection/i });
    await expect(map).toBeVisible({ timeout: 10_000 });
    await map.scrollIntoViewIfNeeded();

    // Hover Australia (grey, not yet placed): tooltip; click: it joins the map.
    const australia = map.locator('[data-country="036"]');
    const aBox = await australia.boundingBox();
    if (!aBox) throw new Error('Australia has no box');
    await page.mouse.move(aBox.x + aBox.width * 0.5, aBox.y + aBox.height * 0.4);
    await expect(tool.getByRole('tooltip')).toContainText('Australia');
    await page.mouse.down();
    await page.mouse.up();
    await expect(tool.getByRole('region', { name: 'Australia' })).toBeVisible();

    // Greenland starts at the equator (about ×1); drag it far north and it is drawn much larger.
    const greenland = tool.getByRole('region', { name: 'Greenland' });
    await expect(greenland).toContainText(/Drawn here×1\.0/);
    const layer = map.locator('path.size-layer').nth(1);
    const gBox = await layer.boundingBox();
    if (!gBox) throw new Error('Greenland has no box');
    const startX = gBox.x + gBox.width / 2;
    const startY = gBox.y + gBox.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    const mapBox = await map.boundingBox();
    if (!mapBox) throw new Error('map has no box');
    // Up to about 70°N: Mercator draws it several times larger there.
    await page.mouse.move(startX, mapBox.y + mapBox.height * 0.12, { steps: 12 });
    await page.mouse.up();
    await expect.poll(async () => Number(/Drawn here×([\d.]+)/.exec((await greenland.textContent()) ?? '')?.[1] ?? 0)).toBeGreaterThan(3);
    expect(thirdParty(foreign)).toEqual([]);
  });
});

test.describe('Photo Location Map', () => {
  test('reads geotagged photos, maps them, previews one and makes no request anywhere', async ({ page }) => {
    const foreign = watchForeign(page);
    await gotoTool(page, 'photo-location-map');
    const tool = widget(page);
    await tool.getByLabel('Photos', { exact: true }).setInputFiles([
      { name: 'eiffel.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(geotaggedJpeg(48.8584, 2.2945, '2024:05:02 10:00:00')) },
      { name: 'bigben.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(geotaggedJpeg(51.5007, -0.1246, '2024:05:01 09:00:00')) },
    ]);
    await expect(tool.getByLabel('Summary')).toContainText('2 of 2 photos have a location');
    await expect(tool.locator('.geo-map__svg path.geo-point')).toHaveCount(2);

    await tool.getByRole('button', { name: 'bigben.jpg' }).click();
    const card = tool.getByRole('region', { name: 'Selected photo' });
    await expect(card).toContainText('51.500700, -0.124600');
    // A JPEG is previewed as itself, through an object URL (no network).
    await expect(card.locator('img.photo-preview')).toHaveAttribute('src', /^blob:/);
    expect(thirdParty(foreign)).toEqual([]);
  });
});
