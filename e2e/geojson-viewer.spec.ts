import { test, expect } from '@playwright/test';
import { type Locator } from '@playwright/test';
import { gotoTool, widget, expectCopies } from './support/toolPage';

/** Viewport position of an SVG element's box (a dot's box is a single point). */
const centreOf = (locator: Locator): Promise<[number, number]> =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2] as [number, number];
  });

/** What the browser's own hit test finds at the element's position: "<class> <data-feature>". */
const hitTest = (locator: Locator): Promise<string | null> =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return hit ? `${hit.getAttribute('class')} ${hit.getAttribute('data-feature')}` : null;
  });

// Covers what jsdom cannot: that feature markup set via innerHTML on an SVG <g> really parses as
// SVG, that the lazily-imported world outline loads, that zero-length "dot" paths actually paint,
// that a real click selects a feature, and that nothing is fetched from another origin.
test.describe('GeoJSON Viewer & Validator', () => {
  test('the example draws real SVG shapes over the world outline', async ({ page }) => {
    await gotoTool(page, 'geojson-viewer');
    const tool = widget(page);

    await tool.getByRole('button', { name: /load example/i }).click();

    const map = tool.getByRole('img', { name: /map of 4 features/i });
    await expect(map).toBeVisible();
    await expect(map.locator('path.geo-land')).toBeAttached({ timeout: 10_000 });
    await expect(map.locator('.geo-features path.geo-area')).toHaveCount(1);
    await expect(map.locator('.geo-features path.geo-line')).toHaveCount(1);
    await expect(map.locator('.geo-features path.geo-point')).toHaveCount(2);

    // Real SVG elements (namespace-correct) — and the zero-length "dot" really paints: the
    // browser's own hit test at its position lands on it.
    await map.scrollIntoViewIfNeeded();
    const point = map.locator('.geo-features path.geo-point[data-feature="1"]');
    expect(await point.evaluate((el) => el.namespaceURI)).toBe('http://www.w3.org/2000/svg');
    expect(await hitTest(point)).toBe('geo-point 1');

    await expect(tool.getByText(/valid geojson — no rfc 7946 problems/i)).toBeVisible();
    await expect(tool.getByRole('alert')).not.toBeAttached();
  });

  test('clicking a feature on the map shows its properties', async ({ page }) => {
    await gotoTool(page, 'geojson-viewer');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await tool.getByRole('img', { name: /map of 4 features/i }).scrollIntoViewIfNeeded();

    // A dot is a zero-length path, so Playwright sees a 0×0 box; click where it is painted.
    const [x, y] = await centreOf(tool.locator('.geo-features path.geo-point[data-feature="1"]'));
    await page.mouse.click(x, y);

    await expect(tool.getByRole('region', { name: 'Selected feature' })).toContainText('New York JFK');
  });

  test('drag pans and the wheel zooms, changing the viewBox', async ({ page }) => {
    await gotoTool(page, 'geojson-viewer');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    const map = tool.getByRole('img', { name: /map of 4 features/i });
    // The wheel must land on the map, so it has to be on screen, not below the fold.
    await map.scrollIntoViewIfNeeded();
    const viewBox = () => map.getAttribute('viewBox');
    const start = await viewBox();

    const box = await map.boundingBox();
    if (!box) throw new Error('map has no box');
    await page.mouse.move(box.x + 40, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + 140, box.y + 90, { steps: 5 });
    await page.mouse.up();
    const panned = await viewBox();
    expect(panned).not.toBe(start);

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -200);
    await expect.poll(viewBox).not.toBe(panned);
  });

  test('reads a KML file and swaps a [lat, lon] point into place', async ({ page }) => {
    await gotoTool(page, 'geojson-viewer');
    const tool = widget(page);

    await tool.getByLabel(/geojson, kml, gpx/i).fill('{"type":"Point","coordinates":[-33.8688,151.2093]}');
    await expect(tool.getByRole('region', { name: 'Validation' })).toContainText(/latitude, longitude/i);
    await tool.getByRole('checkbox', { name: /swap lon\/lat/i }).check();
    await expect(tool.getByText(/output passes every geometry check/i)).toBeVisible();

    await tool
      .getByLabel(/geojson, kml, gpx/i)
      .fill('<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><name>Eiffel</name><Point><coordinates>2.2945,48.8584</coordinates></Point></Placemark></kml>');
    await expect(tool.getByText(/detected: kml/i)).toBeVisible();
    await expect(tool.getByRole('table')).toContainText('Eiffel');
  });

  test('copies GeoJSON output and downloads a PNG of the map', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await gotoTool(page, 'geojson-viewer');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();

    await expectCopies(page, tool.getByRole('button', { name: /copy geojson/i }), /"type": "FeatureCollection"/);

    // Convert to KML and check the browser's own XML parser accepts what was written.
    await tool.getByRole('group', { name: 'Output format' }).getByRole('button', { name: 'KML' }).click();
    const kml = (await tool.getByLabel('Converted output').textContent()) ?? '';
    expect(kml).toContain('<name>London Heathrow (LHR)</name>');
    expect(await page.evaluate((text) => new DOMParser().parseFromString(text, 'application/xml').getElementsByTagName('parsererror').length, kml)).toBe(0);
    const kmlDownload = page.waitForEvent('download');
    await tool.getByRole('button', { name: /download \.kml/i }).click();
    expect((await kmlDownload).suggestedFilename()).toBe('data.kml');

    const download = page.waitForEvent('download');
    await tool.getByRole('button', { name: /^⭳? ?png$/i }).click();
    expect((await download).suggestedFilename()).toBe('map.png');
    await expect(tool.getByRole('alert')).not.toBeAttached();
  });

  test('malformed input shows an error and no shapes', async ({ page }) => {
    await gotoTool(page, 'geojson-viewer');
    const tool = widget(page);

    await tool.getByLabel(/geojson, kml, gpx/i).fill('{"type": "Feature", "geometry": ');

    await expect(tool.getByRole('alert')).toContainText(/not valid json/i);
    await expect(tool.locator('.geo-features path')).toHaveCount(0);
  });

  test('makes no request to another origin', async ({ page }) => {
    const foreign: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.protocol.startsWith('http') && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') foreign.push(request.url());
    });
    await gotoTool(page, 'geojson-viewer');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByRole('img', { name: /map of 4 features/i }).locator('path.geo-land')).toBeAttached({ timeout: 10_000 });

    // Ads/analytics are not part of the tool; only flag requests a tool action could have caused.
    expect(foreign.filter((url) => !/googlesyndication|google-analytics|googletagmanager|cloudflareinsights/.test(url))).toEqual([]);
  });
});
