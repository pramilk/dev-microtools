/**
 * Canonical list of tool categories, in the order they should appear on the homepage
 * and in the sidebar. Adding, renaming, or reordering a category happens here — nowhere
 * else — since `content.config.ts`'s schema and every category-grouped listing all derive
 * from this one array.
 *
 * The order is deliberate, not alphabetical: the broadest, highest-traffic groups lead and
 * the narrowest (`CSS`) trails, so the homepage grid opens on the sections most visitors
 * came for. Alphabetical would put the two-item `CSS` section first.
 */
export const CATEGORIES = [
  'Convert',
  'Format',
  'Data',
  'Generate',
  'Security',
  'Text',
  'Date & Time',
  'AI',
  'Web & Network',
  'Images',
  'PDF',
  'Maps',
  'CSS',
] as const;

export type Category = (typeof CATEGORIES)[number];

/**
 * URL-safe slug for each category's crawlable landing page at `/category/<slug>/`
 * (see `src/pages/category/[category].astro`). Kept as an explicit map rather than a
 * generic slugify() so the mapping is stable even if a category's display name (the
 * `&` in "Web & Network") ever changes — the URL shouldn't move just because the label did.
 */
export const CATEGORY_SLUGS: Record<Category, string> = {
  Convert: 'convert',
  Format: 'format',
  Data: 'data',
  Generate: 'generate',
  Security: 'security',
  Text: 'text',
  'Date & Time': 'date-time',
  AI: 'ai',
  'Web & Network': 'web-network',
  Images: 'images',
  PDF: 'pdf',
  Maps: 'maps',
  CSS: 'css',
};

const CATEGORIES_BY_SLUG: Record<string, Category> = Object.fromEntries(
  CATEGORIES.map((category) => [CATEGORY_SLUGS[category], category])
);

export function categoryFromSlug(slug: string): Category | undefined {
  return CATEGORIES_BY_SLUG[slug];
}

/**
 * Short, genuine per-category description used as the landing page's meta description
 * and on-page intro. Written by hand, one per category, naming the actual tools inside it
 * — a templated "Tools for X" sentence would read as thin/duplicate content across all
 * of the category pages, which CLAUDE.md's SEO section explicitly rules out.
 */
export const CATEGORY_INTROS: Record<Category, string> = {
  Convert:
    'Convert values between the representations developers meet every day: Base64/Base32/Base58 text encodings, URL percent-encoding, CSS colour spaces, Unix chmod permissions between octal and symbolic notation, Docker run commands and Compose files, and JSON or XML samples into typed source code. Every converter shows both directions at once, so you can check a round trip instantly.',
  Format:
    "Beautify or minify code without installing a linter or IDE plugin: pretty-print and validate JSON, format SQL queries, indent XML, minify HTML/CSS/JavaScript for production, and preview Markdown as rendered HTML. Paste malformed input and get a clear error pointing at exactly what's wrong.",
  Data:
    'Open, inspect and reshape data files without a spreadsheet or a database client: browse a CSV, TSV or Excel workbook as a searchable, sortable table, open a SQLite database to read its tables and run read-only SQL, convert between JSON, YAML, CSV and XML, re-encode JSON as compact TOON to cut the tokens it costs in an LLM prompt. Files are read in your browser and never uploaded.',
  Generate:
    'Generate the small artifacts a project always needs: UUIDs, QR codes, barcodes, placeholder text, realistic fake test data, URL-safe slugs, curl commands built from a form, the meta tags or JSON-LD structured data a page is missing, social-share images for link previews, and diagrams drawn from text: Mermaid, Graphviz DOT, or an entity-relationship diagram built straight from your SQL schema. No sign-up, no rate limits, no watermarks.',
  Security:
    'Work with secrets, hashes and headers without sending them anywhere: decode and verify JWTs, hash and check bcrypt passwords, compute MD5/SHA hashes and HMACs, encrypt and decrypt text with AES or an RSA public/private key pair, generate strong random passwords, build a Content-Security-Policy header, produce an RFC 9116 security.txt file, check whether a QR code goes straight to its site or through a redirect service, check a pasted email for phishing signs such as spoofed senders, failed SPF/DKIM/DMARC and deceptive links, grade a site’s HTTP security headers, generate and verify TOTP two-factor codes, and decode an X.509 certificate or CSR to see its names, expiry and key strength.',
  Text: 'Manipulate and inspect plain text: test a regex against sample input live, diff two blocks of text or JSON line by line, count words and characters, convert between camelCase/snake_case/Title Case, strip duplicate lines, and reveal invisible Unicode characters hiding in pasted text.',
  'Date & Time':
    'Work with dates, times and schedules without a library or a spreadsheet: convert Unix timestamps and the Windows, .NET, Chrome and Apple epochs, compare a meeting time across time zones and find the hours everyone is at work, count the days between two dates or add months and business days to one, parse and build ISO 8601 durations, and explain or build cron expressions in Unix, Quartz and AWS EventBridge syntax with the next run times in any time zone.',
  AI: 'Tools for working with AI systems and the crawlers behind them: count how many tokens a prompt costs against a model’s context window, and generate a robots.txt with an explicit policy for which AI crawlers may train on or cite your site.',
  'Web & Network':
    'Inspect the networking and browser details behind a request: parse a URL into its components, decode a User-Agent string, calculate an IPv4 subnet’s usable range, check an npm package’s real install size, look up ASCII/Unicode keycodes, and see what your browser exposes via fingerprinting.',
  Images:
    'Edit and convert images entirely on-device: remove a photo’s background, blur faces and license plates, crop and resize, compress without a quality hit, convert between PNG/JPEG/WebP, upscale a small image up to 8x, optimize an SVG’s file size, embed an image as Base64, and generate a full favicon package from one source file.',
  PDF: 'Work with PDF files without uploading them anywhere: combine several PDFs into one, with page ranges, rotation and drag-to-reorder, while keeping bookmarks, links and fillable form fields intact; or shrink a PDF by re-encoding and downsampling its images to a chosen format, quality and resolution, while text stays sharp and selectable. Everything runs on-device, so confidential documents never leave your browser.',
  Maps: 'Work with geographic data and map projections without a GIS or an online map service: view GeoJSON, KML, GPX, WKT or CSV coordinates on a map, validate them against RFC 7946, fix swapped latitude and longitude or broken polygon rings, convert between the formats, and compare how Mercator, Equal Earth, Robinson, a globe and other projections distort the world. No map tiles are fetched, so nothing reveals where your data is.',
  CSS: 'Build CSS visual effects with a live preview and copyable output: layered box-shadows with adjustable blur, spread and colour, linear/radial gradients with multiple colour stops, and a full 50-950 tint/shade scale plus colour harmonies generated from one base colour — tweak with controls and copy the finished CSS straight into your stylesheet.',
};

/** Short, distinct <title>/H1 per category page — not a templated "X Tools" for every category. */
export const CATEGORY_HEADLINES: Record<Category, string> = {
  Convert: 'Encoding & Format Converters',
  Format: 'Code Formatters & Beautifiers',
  Data: 'Data Viewers & Converters — CSV, Excel, SQLite, JSON',
  Generate: 'Generators — UUID, QR, Fake Data & More',
  Security: 'Security & Cryptography Tools',
  Text: 'Text & String Utilities',
  'Date & Time': 'Date, Time & Cron Tools',
  AI: 'AI & LLM Developer Tools',
  'Web & Network': 'Web & Network Developer Tools',
  Images: 'Image Editing & Conversion Tools',
  PDF: 'PDF Tools — Merge & Compress PDFs in Your Browser',
  Maps: 'Map Tools — GeoJSON, KML, GPX & Map Projections',
  CSS: 'CSS Generators — Gradients & Shadows',
};
