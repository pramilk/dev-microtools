# DevMicroTools

[devmicrotools.com](https://devmicrotools.com) — free developer utilities (JSON formatter,
regex tester, Base64, JWT decoder, hashing, diff checker, QR codes, and more) that run
entirely in your browser.

There is no backend. Every tool is client-side JavaScript, and nothing you paste into a
tool is ever sent to us. Two tools are an explicit exception: cURL Command Builder's "Send
request" and Bundle Size Checker's "Check size" / "Check all dependencies" fire a real
request straight from your browser to a third party (the URL you built, or the public npm
registry/esm.sh) — but only when you press that specific button, never on page load or
keystroke, and never through any server of ours. Every other tool never makes a network
request at all. You can verify this yourself: open DevTools → Network while using any tool.

## Tools

Within each category, tools are ordered by importance (highest first) — the same order
used on the site's homepage directory. Related tools are kept adjacent (e.g. the two Cron
tools, the three CSS generators).

### Convert

| Tool | Description |
|---|---|
| [Docker Run ↔ Compose Converter](https://devmicrotools.com/docker-run-compose-converter/) | Convert a docker run command into a compose service, or a compose service back into a docker run command. |
| [Base Converter](https://devmicrotools.com/base-encode-decode/) | Encode and decode Base64, Base32 and Base58 in one tool — text or file, with format-specific options for each. |
| [URL Encoder & Decoder](https://devmicrotools.com/url-encode-decode/) | Percent-encode or decode URLs, and break one down into its parts. |
| [Color Converter](https://devmicrotools.com/color-converter/) | Convert between HEX, RGB, HSL and OKLCH, with WCAG contrast checking. |
| [Chmod Calculator](https://devmicrotools.com/chmod-calculator/) | Convert Unix file permissions between octal (755) and symbolic (rwxr-xr-x) notation, with checkboxes and setuid/setgid/sticky bits. |
| [JSON & XML to Types](https://devmicrotools.com/json-to-types/) | Turn a JSON or XML sample into TypeScript, Go, Java, C#, Kotlin, Swift, Rust or Python type definitions, with nested objects and optional fields inferred. |


### Format

| Tool | Description |
|---|---|
| [JSON Formatter](https://devmicrotools.com/json-formatter/) | Beautify, minify, validate and repair broken JSON entirely in your browser. |
| [HTML / CSS / JS Minifier](https://devmicrotools.com/html-css-js-minifier/) | Shrink HTML, CSS or JavaScript by stripping comments and unnecessary whitespace. |
| [SQL Formatter](https://devmicrotools.com/sql-formatter/) | Beautify a SQL query with consistent indentation and keyword casing. |
| [XML Formatter](https://devmicrotools.com/xml-formatter/) | Pretty-print, minify, validate, or convert XML to JSON — all in the browser. |
| [Markdown Previewer](https://devmicrotools.com/markdown-previewer/) | Live-preview Markdown as HTML, or convert HTML back into Markdown, right in your browser. |
| [GraphQL Formatter & Validator](https://devmicrotools.com/graphql-tools/) | Format, minify and validate GraphQL queries and schemas, with optional schema-aware checks. |
| [OpenAPI & Swagger Viewer](https://devmicrotools.com/openapi-viewer/) | Browse an OpenAPI 3.x or Swagger 2.0 spec as readable endpoints, parameters, responses and schemas. |

### Data

| Tool | Description |
|---|---|
| [JSON, YAML, CSV & XML Converter](https://devmicrotools.com/data-format-converter/) | Convert data between JSON, YAML, CSV and XML in either direction. |
| [JSON to TOON Converter](https://devmicrotools.com/toon-converter/) | Convert JSON to compact TOON and back, with a token-count comparison for LLM prompts. |
| [CSV & Excel Viewer](https://devmicrotools.com/csv-excel-viewer/) | Open a CSV, TSV or Excel (.xlsx) file as a searchable, sortable table and export it as CSV or JSON. |
| [SQLite Viewer](https://devmicrotools.com/sqlite-viewer/) | Open a SQLite database file to browse tables, inspect the schema and run read-only SQL, all in your browser. |
### Generate

| Tool | Description |
|---|---|
| [QR Code Generator](https://devmicrotools.com/qr-code-generator/) | Turn text or a URL into a scannable QR code — download as PNG or SVG. |
| [UUID Generator](https://devmicrotools.com/uuid-generator/) | Generate v4 or time-ordered v7 UUIDs in bulk, and inspect existing ones. |
| [Lorem Ipsum Generator](https://devmicrotools.com/lorem-ipsum-generator/) | Generate Lorem Ipsum placeholder text as paragraphs, sentences or words. |
| [Fake Data Generator](https://devmicrotools.com/fake-data-generator/) | Generate realistic fake names, emails, addresses and more as JSON or CSV. |
| [Barcode Generator](https://devmicrotools.com/barcode-generator/) | Turn text or digits into a real, scannable Code 128, Code 39, EAN-13, or UPC-A barcode. |
| [cURL Command Builder](https://devmicrotools.com/curl-command-builder/) | Turn a method, URL, headers, body and auth into a correctly-escaped curl command. |
| [Slug Generator](https://devmicrotools.com/slug-generator/) | Turn a title into a clean, URL-friendly slug — separator, casing and length options. |
| [Meta Tag & Open Graph Generator](https://devmicrotools.com/meta-tag-generator/) | Build SEO, Open Graph and Twitter Card meta tags for a page, with a live search-result and social-card preview. |
| [JSON-LD Schema Generator](https://devmicrotools.com/json-ld-generator/) | Build Article, Product, FAQ, How-to, Organization or Breadcrumb structured data from a form. |
| [Mermaid Diagram Generator](https://devmicrotools.com/mermaid-diagram-generator/) | Write Mermaid syntax and see the diagram render live — flowcharts, sequence diagrams, ER diagrams, Gantt charts and more. |
| [Code to Image Generator](https://devmicrotools.com/code-image-generator/) | Turn a code snippet into a shareable PNG or SVG with syntax colours, themes and a window frame. |
| [Graphviz Diagram Generator](https://devmicrotools.com/graphviz-diagram-generator/) | Write Graphviz DOT source and see the graph render live with any layout engine, then export SVG, PNG or PDF. |
| [SQL to ER Diagram](https://devmicrotools.com/sql-to-er-diagram/) | Paste CREATE TABLE statements and get an entity-relationship diagram, plus the Mermaid source. |
| [Open Graph Image Generator](https://devmicrotools.com/open-graph-image-generator/) | Design a 1200×630 social-share card for a link preview and download it as a PNG. |

### Security

| Tool | Description |
|---|---|
| [Password Generator](https://devmicrotools.com/password-generator/) | Create strong random passwords with adjustable length and character types. |
| [Hash Generator](https://devmicrotools.com/hash-generator/) | Compute MD5, SHA-1 and SHA-2 digests, and verify a checksum against them. |
| [JWT Debugger](https://devmicrotools.com/jwt-decoder/) | Decode, verify and sign JSON Web Tokens without uploading them anywhere. |
| [Bcrypt Generator](https://devmicrotools.com/bcrypt-generator/) | Generate a bcrypt hash from a password, or verify a password against one. |
| [CSP Header Builder & Analyzer](https://devmicrotools.com/csp-header-builder/) | Build a Content-Security-Policy header from a form, or paste one to get it linted and explained. |
| [security.txt Generator](https://devmicrotools.com/security-txt-generator/) | Build a standards-compliant security.txt file (RFC 9116) with validated Contact and Expires fields. |
| [AES Encrypt / Decrypt](https://devmicrotools.com/aes-encrypt-decrypt/) | Encrypt and decrypt text or files with AES (GCM, CBC or CTR) using a passphrase or a raw hex key. |
| [RSA Encrypt / Decrypt](https://devmicrotools.com/rsa-encrypt-decrypt/) | Encrypt text with an RSA public key and decrypt it with the private key (RSA-OAEP), or generate a new key pair. |
| [QR Code Link Checker](https://devmicrotools.com/qr-code-link-checker/) | Scan a QR code and see whether it goes straight to its site or through a redirect service. |
| [Phishing Email Checker](https://devmicrotools.com/phishing-email-checker/) | Paste an email's source to spot spoofed senders, failed SPF/DKIM/DMARC, deceptive links and risky attachments. |
| [Security Headers Analyzer](https://devmicrotools.com/security-headers-analyzer/) | Paste HTTP response headers to grade HSTS, CSP, cookies, clickjacking and CORS, with ready-to-use fixes. |
| [TOTP Generator](https://devmicrotools.com/totp-generator/) | Generate and check live TOTP two-factor codes from a base32 secret, with a countdown and QR code. |
| [Certificate Decoder](https://devmicrotools.com/x509-certificate-decoder/) | Decode a PEM certificate or CSR to see names, expiry, key, fingerprints and problems, plus a hostname check. |
| [PEM & ASN.1 Decoder](https://devmicrotools.com/asn1-decoder/) | Decode PEM, base64 or hex DER into an ASN.1 tree, and identify public keys with their size and SPKI hash. |

### Text

| Tool | Description |
|---|---|
| [Regex Tester](https://devmicrotools.com/regex-tester/) | Test regular expressions with live highlighting, groups and replace preview. |
| [Word Counter](https://devmicrotools.com/word-counter/) | Count words and characters, convert text case, and find and replace text. |
| [Diff Checker](https://devmicrotools.com/diff-checker/) | Compare two texts or JSON documents and see exactly what changed. |
| [Case Converter](https://devmicrotools.com/case-converter/) | Convert text between nine common casing styles, plus a smarter AI-assisted Sentence case. |
| [Duplicate Line Remover](https://devmicrotools.com/duplicate-line-remover/) | Find duplicate lines, sentences, or paragraphs and remove one, some, or all of them. |
| [Invisible & Homoglyph Inspector](https://devmicrotools.com/invisible-char-inspector/) | Find zero-width characters, bidi overrides, odd whitespace and Latin-lookalike homoglyphs, then clean them. |
| [ASCII Text Banner Generator](https://devmicrotools.com/ascii-text-banner-generator/) | Convert any text into big block-letter ASCII art — pick the fill character, size and spacing, then copy or download. |

### Date & Time

| Tool | Description |
|---|---|
| [Timestamp Converter](https://devmicrotools.com/timestamp-converter/) | Convert Unix, FILETIME, .NET, WebKit and Apple epoch timestamps to dates and back. |
| [Timezone Converter](https://devmicrotools.com/timezone-converter/) | Convert a time across time zones and find the working hours everyone shares. |
| [Date Calculator](https://devmicrotools.com/date-calculator/) | Find the time between two dates, or add and subtract days, months and business days. |
| [Cron Expression Explainer](https://devmicrotools.com/cron-expression-explainer/) | Explain Unix, Quartz and AWS EventBridge cron expressions and list the next runs. |
| [Cron Expression Generator](https://devmicrotools.com/cron-expression-generator/) | Build a cron expression from simple field controls instead of writing the syntax by hand, with a live plain-English description and next run times. |
| [ISO 8601 Duration Parser](https://devmicrotools.com/iso-duration-parser/) | Parse and build ISO 8601 durations such as PT1H30M, with totals and a date calculator. |

### AI

| Tool | Description |
|---|---|
| [LLM Token Counter](https://devmicrotools.com/llm-token-counter/) | Count tokens in a prompt and estimate the API cost across GPT, Claude and Gemini models. |
| [robots.txt & llms.txt Generator](https://devmicrotools.com/robots-txt-generator/) | Allow or block AI crawlers by name and generate a matching robots.txt and llms.txt. |

### Web & Network

| Tool | Description |
|---|---|
| [Bundle Size Checker](https://devmicrotools.com/bundle-size-checker/) | Check an npm package's real gzipped size, README and project health, or size a whole package.json at once. |
| [ASCII, Unicode & Keycode Inspector](https://devmicrotools.com/ascii-unicode-keycode-inspector/) | Look up any ASCII or Unicode character by code, hex, or name, and inspect a live keyboard event's key, code, keyCode and modifiers as you press it. |
| [CIDR / Subnet Calculator](https://devmicrotools.com/cidr-subnet-calculator/) | Calculate network address, broadcast address, host range and mask from a CIDR block. |
| [User-Agent Parser](https://devmicrotools.com/user-agent-parser/) | Parse a User-Agent string into browser, OS, rendering engine and device type. |
| [URL Parser](https://devmicrotools.com/url-parser/) | Decompose a URL into its parts and edit its query parameters live. |
| [Browser Fingerprint Inspector](https://devmicrotools.com/browser-fingerprint-inspector/) | See what your browser's JavaScript reveals (fonts, canvas/WebGL, permissions, timezone) and what the server already saw on the request (IP, geo, headers). |

### Images

| Tool | Description |
|---|---|
| [Image Compressor](https://devmicrotools.com/image-compressor/) | Compress JPEG, PNG, or WebP images in your browser — batch multiple files, compare before/after, download as a zip. |
| [Background Remover](https://devmicrotools.com/background-remover/) | Remove a photo's background with an on-device AI model (u2netp via onnxruntime-web/WASM) — no upload, runs entirely in your browser. |
| [Image Format Converter](https://devmicrotools.com/image-format-converter/) | Convert one or many images between PNG, JPEG, WebP, BMP and ICO — including SVG rasterization — right in your browser. |
| [Favicon Generator](https://devmicrotools.com/favicon-generator/) | Generate favicon.ico, every standard PNG size, apple-touch-icon, Android/PWA icons and a web manifest — plus the HTML snippet — from one uploaded image. |
| [Image Cropper](https://devmicrotools.com/image-cropper/) | Crop an image to a selected area and resize it to exact pixel dimensions, right in your browser. |
| [Image Upscaler](https://devmicrotools.com/image-upscaler/) | Enlarge a photo 2x-8x with a sharp Lanczos resample — right in your browser, no upload required. |
| [Image ↔ Base64 Converter](https://devmicrotools.com/image-base64-converter/) | Convert an image to base64 for inlining in CSS/HTML, or decode base64 back into an image. |
| [SVG Optimizer](https://devmicrotools.com/svg-optimizer/) | Strip comments, metadata, and editor cruft from SVG markup — tune precision, compare before/after, download. |
| [Face & Plate Blur](https://devmicrotools.com/face-plate-blur/) | Blur, pixelate, or black out faces (auto-detected on-device), license plates, or anything else sensitive in a photo — right in your browser. |
| [ASCII Art Generator](https://devmicrotools.com/ascii-art-generator/) | Convert an image into ASCII text art — pick the character set, width and contrast, then copy or download it. |
| [Image to Text (OCR)](https://devmicrotools.com/image-to-text/) | Extract English text from a screenshot, photo or scan with OCR that runs entirely in your browser. |
| [Passport & Visa Photo Maker](https://devmicrotools.com/passport-photo-maker/) | Passport and visa photos sized by country, with automatic checks, print sheets and file-size limits. |

### PDF

| Tool | Description |
|---|---|
| [PDF Compressor](https://devmicrotools.com/pdf-compressor/) | Shrink PDFs in your browser — pick image format, quality and DPI; text stays sharp and nothing is uploaded. |
| [Merge PDF](https://devmicrotools.com/merge-pdf/) | Combine PDFs in any order — pick pages, rotate, keep bookmarks and form fields, and preview. Nothing is uploaded. |
| [PDF Image Extractor](https://devmicrotools.com/pdf-image-extractor/) | Pull every image out of a PDF at full quality — preview, then download one or all as a ZIP. Nothing is uploaded. |
| [Image to PDF](https://devmicrotools.com/image-to-pdf/) | Turn JPG, PNG, WebP and other images into one PDF — reorder, rotate, pick page size and margins. Nothing is uploaded. |
| [PDF to Image](https://devmicrotools.com/pdf-to-image/) | Turn PDF pages into JPEG or PNG images — pick pages, resolution and quality. Nothing is uploaded. |
| [Split PDF](https://devmicrotools.com/split-pdf/) | Split a PDF by ranges, every N pages, bookmarks or size — or pick pages from thumbnails. Nothing is uploaded. |
| [Organize PDF](https://devmicrotools.com/organize-pdf/) | Reorder, rotate, delete and insert PDF pages; add page numbers, a watermark or a background. Nothing is uploaded. |
| [Protect PDF](https://devmicrotools.com/protect-pdf/) | Add an open password and restrict printing, copying and editing, with AES-256. Nothing is uploaded. |
| [Unlock PDF](https://devmicrotools.com/unlock-pdf/) | Remove a PDF's password or restrictions when you know the password. Reads RC4 to AES-256. Nothing is uploaded. |
| [PDF to Word](https://devmicrotools.com/pdf-to-word/) | Convert a text-based PDF into an editable .docx — headings, paragraphs, lists and simple tables rebuilt. Nothing is uploaded. |
| [PDF to Markdown](https://devmicrotools.com/pdf-to-markdown/) | Convert a text-based PDF to Markdown with headings, lists and code kept, plus a token estimate. Nothing is uploaded. |
| [PDF to Text (OCR)](https://devmicrotools.com/pdf-to-text/) | Extract text from a PDF, and read scanned pages with optional OCR on request. English only, nothing uploaded. |
| [Redact PDF](https://devmicrotools.com/redact-pdf/) | Permanently black out text and images in a PDF — by drawing boxes or searching. Nothing is uploaded. |
| [PDF Metadata](https://devmicrotools.com/pdf-metadata/) | View, edit or strip a PDF's hidden author, dates, software and XMP data. Nothing is uploaded. |

### Maps

| Tool | Description |
|---|---|
| [GeoJSON Viewer, Validator & Converter](https://devmicrotools.com/geojson-viewer/) | View and validate GeoJSON, KML, GPX, WKT or CSV on a map, fix common mistakes, and convert between the formats. |
| [Map Projection Explorer](https://devmicrotools.com/map-projection-explorer/) | See the world in 18 map projections, compare two side by side, and measure how each one distorts area and shape. |
| [Coordinate Converter (EPSG)](https://devmicrotools.com/coordinate-converter/) | Convert coordinates or GeoJSON between EPSG systems — lat/long, Web Mercator, UTM, national grids — with DMS and MGRS. |
| [Distance & Bearing Calculator](https://devmicrotools.com/distance-bearing-calculator/) | Measure distance and bearing between coordinates, see the great-circle route on a map, and find a destination point. |
| [Choropleth Map Maker](https://devmicrotools.com/choropleth-map-maker/) | Turn a CSV of countries and values into a colour-coded world map, then download it as SVG or PNG. |
| [Country Size Comparison](https://devmicrotools.com/country-size-comparison/) | Drag countries across a Mercator map to see how big they really are, and how each map projection distorts their size. |
| [Photo Location Map](https://devmicrotools.com/photo-location-map/) | Pick a folder of photos to see where each was taken on a map, from their GPS metadata. Nothing is uploaded. |
| [Antipode Map](https://devmicrotools.com/antipode-map/) | Find what is on the exact opposite side of the world from you, on two globes and a map. |
| [Day and Night Map & Sun Times](https://devmicrotools.com/day-night-map/) | Live day and night world map with sunrise, sunset, twilight and the Sun's path for any place and date. |
| [Solar and Lunar Eclipse Map](https://devmicrotools.com/solar-eclipse-map/) | Solar and lunar eclipses 1950–2100 on a map, with times and past and coming eclipses for your place. |
| [Disputed Borders Map](https://devmicrotools.com/disputed-borders-map/) | Disputed territories on a world map, and how different countries' viewpoints show each of them. |

### CSS

| Tool | Description |
|---|---|
| [CSS Gradient Generator](https://devmicrotools.com/css-gradient-generator/) | Build linear, radial and conic gradients visually and copy the CSS. |
| [Color Palette Generator](https://devmicrotools.com/color-palette-generator/) | Turn one colour into a full 50-950 tint/shade scale plus five colour-harmony sets, exportable as CSS, Tailwind, SCSS, or JSON. |
| [CSS Box-Shadow Generator](https://devmicrotools.com/css-box-shadow-generator/) | Build single or layered box-shadows visually and copy the CSS. |

## Stack

- [Astro](https://astro.build) — static output, zero JS shipped by default
- [Preact](https://preactjs.com) islands for the interactive part of each tool page only
- TypeScript in strict mode
- [Vitest](https://vitest.dev) + `@testing-library/preact` for unit and component tests
- Deployed as static assets on Cloudflare Workers

## Architecture

```
src/
  layouts/BaseLayout.astro   # head/meta/JSON-LD, header, footer, analytics
  components/                # Header, Footer, ToolCard, RelatedTools, AdSlot, ToolIsland, ...
  content/tools/<slug>.mdx   # per-tool metadata + written content (required by content.config.ts)
  islands/<Tool>.tsx         # one Preact component per tool — the interactive widget
  islands/shared/            # primitives reused across tools (CopyButton, FindingList, CollapsibleHelp, ...)
  lib/tools/<name>.ts        # pure, framework-free, unit-tested logic
  lib/toolRegistry.ts        # slug -> component registration
  lib/toolIcons.ts           # slug -> short sidebar/directory label
  styles/tool.css            # shared tool UI styles (tool-bar, messages, result cards, findings)
  pages/
    index.astro              # tool directory
    [slug].astro              # dynamic route over the content collection (tools live at /<slug>/)
    llms.txt.ts              # /llms.txt, generated from the content collection
public/                      # robots.txt (AI crawler policy), ads.txt, favicon
```

Each tool keeps three concerns separate: pure logic (`lib/tools/`), UI/state (`islands/`),
and content (`content/tools/`). Adding a new tool is additive — one file in each of those
three places, plus three slug registrations (`lib/toolRegistry.ts`, the dispatch in
`components/ToolIsland.astro`, and `lib/toolIcons.ts`) — never a change to another tool's
code. Shared pieces (the findings list, the collapsible "how do I get this input?" help)
live in `islands/shared/` and are extended, not copied.

See [AGENTS.md](AGENTS.md) for the full set of engineering conventions this project follows
(performance budget, testing requirements, SOLID layering, SEO requirements) — the same file
guides both human contributors and AI coding agents working in this repo.

## Development

```sh
npm install
npm run dev          # dev server at localhost:4321
npm run build        # production build to dist/
npm run preview      # serve the built site locally
npm run test         # unit + component tests
npm run test:e2e     # build, then Playwright smoke tests against the built site
```

## License

[MIT](LICENSE)
