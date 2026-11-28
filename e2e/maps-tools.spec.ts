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

test.describe('Antipode Map', () => {
  test('names the far side, follows a click on the map and makes no request anywhere', async ({ page }) => {
    const foreign = watchForeign(page);
    await gotoTool(page, 'antipode-map');
    const tool = widget(page);
    await expect(tool.getByText(/The other side of the world from Madrid, Spain is in New Zealand/)).toBeVisible({ timeout: 10_000 });

    const input = tool.getByLabel('Where are you?');
    const map = tool.getByRole('img', { name: /every land mass/i });
    await map.scrollIntoViewIfNeeded();
    const box = await map.boundingBox();
    if (!box) throw new Error('map has no box');
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.25);
    await expect(input).toHaveValue(/^4\d\.\d{4}, -?\d\.\d{4}$/);
    expect(thirdParty(foreign)).toEqual([]);
  });

  test('zooms with the wheel and pans by dragging without picking a point', async ({ page }) => {
    await gotoTool(page, 'antipode-map');
    const tool = widget(page);
    await expect(tool.locator('.antipode-flipped')).toBeAttached({ timeout: 10_000 });
    const input = tool.getByLabel('Where are you?');
    const views = [
      { map: tool.getByRole('img', { name: /every land mass/i }), controls: tool.getByRole('group', { name: 'Zoom the world map' }) },
      { map: tool.getByRole('img', { name: /globe centred on madrid/i }), controls: tool.getByRole('group', { name: /zoom globe centred on madrid/i }) },
    ];
    for (const { map, controls } of views) {
      await map.scrollIntoViewIfNeeded();
      const box = await map.boundingBox();
      if (!box) throw new Error('map has no box');
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      await page.mouse.move(cx, cy);
      const scrolled = await page.evaluate(() => window.scrollY);
      await page.mouse.wheel(0, -400);
      await expect(controls.getByRole('button', { name: 'Reset' })).toBeEnabled();
      expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
      const picture = async () => (await map.getAttribute('viewBox')) + (await map.innerHTML());
      const before = await picture();
      await page.mouse.down();
      await page.mouse.move(cx + 60, cy + 30, { steps: 5 });
      await page.mouse.up();
      await expect.poll(picture).not.toBe(before);
      await expect(input).toHaveValue('Madrid, Spain');
    }
  });

  test('uses the browser location when allowed', async ({ page, context }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 31.23, longitude: 121.47 });
    await gotoTool(page, 'antipode-map');
    const tool = widget(page);
    await tool.getByRole('button', { name: /use my location/i }).click();
    await expect(tool.getByText(/is in Argentina/)).toBeVisible({ timeout: 10_000 });
  });
});

test.describe('Day and Night Map', () => {
  test('shows the example sun times, moves with the slider and downloads a PNG', async ({ page }) => {
    const foreign = watchForeign(page);
    await gotoTool(page, 'day-night-map');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    const times = tool.getByLabel('Sun times');
    await expect(times).toContainText('04:43');
    await expect(times).toContainText('21:22');
    await expect(tool.locator('.sun-land')).toBeAttached({ timeout: 10_000 });
    await expect(tool.locator('.sun-night')).toHaveCount(4);

    const night = await tool.locator('.sun-night').first().getAttribute('d');
    await tool.getByLabel('Time of day').fill('0');
    await expect(tool.getByText(/At 00:00 on 21 June 2026/)).toBeVisible();
    await expect(tool.locator('.sun-night').first()).not.toHaveAttribute('d', night ?? '');

    const download = page.waitForEvent('download');
    await tool.getByRole('button', { name: 'PNG' }).click();
    expect((await download).suggestedFilename()).toBe('day-night-map.png');
    await expect(tool.getByRole('alert')).not.toBeAttached();
    expect(thirdParty(foreign)).toEqual([]);
  });
});

test.describe('Solar Eclipse Map', () => {
  test('draws the example, shows local times, follows the slider and downloads a PNG', async ({ page }) => {
    const foreign = watchForeign(page);
    await gotoTool(page, 'solar-eclipse-map');
    const tool = widget(page);
    await expect(tool.getByLabel('Eclipse', { exact: true })).not.toHaveValue('', { timeout: 20_000 });
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByLabel('Local circumstances')).toContainText(/Totality13:4\d/);
    await expect(tool.locator('.ecl-band')).toHaveAttribute('d', /M.+Z/);
    await expect(tool.locator('.ecl-zone')).toHaveCount(5);
    await expect(tool.locator('.ecl-equator')).toBeAttached();
    await expect(tool.locator('.ecl-map-sun')).toBeVisible();
    await expect(tool.locator('.ecl-map-moon')).toBeVisible();

    await tool.getByRole('combobox', { name: 'Map projection' }).selectOption('orthographic');
    await expect(tool.locator('.ecl-band')).toHaveAttribute('d', /M.+Z/);
    await tool.locator('.ecl-map').scrollIntoViewIfNeeded();
    const before = await tool.locator('.ecl-land').getAttribute('d');
    const globe = await tool.locator('.ecl-map').boundingBox();
    if (!globe) throw new Error('no map');
    await page.mouse.move(globe.x + globe.width / 2, globe.y + globe.height / 2);
    await page.mouse.down();
    await page.mouse.move(globe.x + globe.width / 2 + 90, globe.y + globe.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect(tool.locator('.ecl-land')).not.toHaveAttribute('d', before ?? '');
    await tool.getByRole('combobox', { name: 'Map projection' }).selectOption('natural-earth');

    await tool.getByLabel('Time relative to greatest eclipse, minutes').fill('0');
    await expect(tool.locator('.ecl-umbra')).toBeAttached();

    const download = page.waitForEvent('download');
    await tool.getByRole('button', { name: 'PNG' }).click();
    expect((await download).suggestedFilename()).toBe('solar-eclipse-2024-04-08.png');
    await expect(tool.getByRole('alert')).not.toBeAttached();
    expect(thirdParty(foreign)).toEqual([]);
  });

  test('offers a compact city list, then shows lunar eclipses and the list for the place', async ({ page }) => {
    await gotoTool(page, 'solar-eclipse-map');
    const tool = widget(page);
    await expect(tool.getByLabel('Eclipse', { exact: true })).not.toHaveValue('', { timeout: 20_000 });

    await tool.getByLabel('Your place (optional)').click();
    const list = tool.getByRole('listbox', { name: 'City suggestions' });
    await expect(list).toBeVisible();
    expect((await list.boundingBox())?.height).toBeLessThan(260);
    await tool.getByLabel('Your place (optional)').fill('lond');
    await list.getByRole('option', { name: 'London, United Kingdom' }).click();
    await expect(list).toBeHidden();

    await tool.getByLabel('Eclipse type').selectOption('lunar');
    await expect(tool.getByLabel('Eclipse facts')).toContainText('lunar eclipse');
    await expect(tool.locator('.ecl-lunar')).toBeVisible();
    await expect(tool.getByRole('table', { name: 'Coming up' }).locator('tbody tr')).toHaveCount(10, { timeout: 20_000 });
    await expect(tool.getByRole('table', { name: 'Recent past' }).locator('tbody tr')).toHaveCount(5);
  });
});

test.describe('Disputed Borders Map', () => {
  test('recolours by viewpoint, shows a tooltip and details, and makes no outside request', async ({ page }) => {
    const foreign = watchForeign(page);
    await gotoTool(page, 'disputed-borders-map');
    const tool = widget(page);
    await expect(tool.locator('[data-area="crimea"]')).toBeAttached({ timeout: 20_000 });

    await tool.getByRole('button', { name: /load example/i }).click();
    const card = tool.getByRole('region', { name: 'Selected area' });
    await expect(card).toContainText('Russian Federation');
    const crimea = tool.locator('[data-area="crimea"]');
    const russian = await crimea.getAttribute('class');
    await tool.getByLabel('Viewpoint').selectOption('US');
    await expect(crimea).not.toHaveAttribute('class', russian ?? '');

    await crimea.scrollIntoViewIfNeeded();
    await crimea.hover({ force: true });
    await expect(tool.getByRole('tooltip')).toContainText('Crimea');

    const download = page.waitForEvent('download');
    await tool.getByRole('button', { name: 'PNG' }).click();
    expect((await download).suggestedFilename()).toBe('disputed-borders.png');
    await expect(tool.getByRole('alert')).not.toBeAttached();

    await tool.getByLabel('Map style').selectOption('one');
    await expect(tool.locator('.db-fill').first()).toBeAttached();
    await expect(tool.locator('.db-area')).toHaveCount(0);
    await expect(tool.getByRole('button', { name: 'PNG' })).toBeDisabled();
    await expect(tool.getByRole('button', { name: 'SVG' })).toBeDisabled();
    expect(thirdParty(foreign)).toEqual([]);
  });
});
