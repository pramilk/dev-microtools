/**
 * Passport and visa photo rules by country, with where each came from. Collected 2026-11-28.
 * `verified` records how far each entry was checked; show it to the reader. Heads are measured
 * chin to crown, as a fraction of the photo's height. Review periodically: rules change.
 */

export const SPECS_CHECKED = '28 November 2026';

export interface HeadRange {
  min: number;
  max: number;
}

export interface DigitalSpec {
  widthPx: number;
  heightPx: number;
  /** The smallest width accepted, when a smaller image is allowed to meet a file size. */
  minWidthPx?: number;
  minKB?: number;
  maxKB?: number;
  head?: HeadRange;
}

export interface SpecSource {
  title: string;
  url: string;
}

export type Verified = 'read' | 'search' | 'unofficial';

export const VERIFIED_LABEL: Record<Verified, string> = {
  read: 'Checked on the official page',
  search: 'Taken from official pages as quoted by a web search; open the source to confirm',
  unofficial: 'No official page was found; taken from secondary guides. Confirm before using',
};

export interface PhotoSpec {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
  /** False for online-only applications, where there is nothing to print. */
  printable: boolean;
  /** Null when no head size is stated. */
  head: HeadRange | null;
  headText: string;
  background: string;
  fill: string;
  digital: DigitalSpec | null;
  /** What the authority says about editing, when it says anything. */
  editing: string | null;
  notes: readonly string[];
  verified: Verified;
  sources: readonly SpecSource[];
}

const mm = (min: number, max: number, height: number): HeadRange => ({ min: min / height, max: max / height });

const WHITE = '#ffffff';
const GREY = '#e8e8e8';
const CREAM = '#f3efe2';

export const PHOTO_SPECS: readonly PhotoSpec[] = [
  {
    id: 'us-passport',
    name: 'United States — passport',
    widthMm: 51,
    heightMm: 51,
    printable: true,
    head: mm(25, 35, 51),
    headText: '25–35 mm (1 to 1⅜ in)',
    background: 'White or off-white, no shadows or texture',
    fill: WHITE,
    digital: { widthPx: 1200, heightPx: 1200, minKB: 54, maxKB: 10_240 },
    editing: 'Do not alter the photo with software, phone apps, filters or AI.',
    notes: ['2 × 2 inches. No glasses. Taken within the last 6 months.', 'The file limits are those of the online upload.'],
    verified: 'search',
    sources: [
      { title: 'US Department of State: passport photos', url: 'https://travel.state.gov/en/passports/apply/help/photos.html' },
      { title: 'US Department of State: uploading a digital photo', url: 'https://travel.state.gov/en/passports/renew-replace/online/upload-digital-photo.html' },
    ],
  },
  {
    id: 'us-visa',
    name: 'United States — visa',
    widthMm: 51,
    heightMm: 51,
    printable: true,
    head: { min: 0.5, max: 0.69 },
    headText: '50–69% of the height',
    background: 'Plain white or off-white',
    fill: WHITE,
    digital: { widthPx: 1200, heightPx: 1200, minWidthPx: 600, maxKB: 240 },
    editing: 'Photos must not be digitally enhanced or altered to change your appearance.',
    notes: ['The digital image must be square, 600 to 1200 pixels, JPEG.'],
    verified: 'search',
    sources: [
      { title: 'US visas: digital image requirements', url: 'https://travel.state.gov/content/travel/en/us-visas/visa-information-resources/photos/digital-image-requirements.html' },
      { title: 'US visas: photo requirements', url: 'https://travel.state.gov/content/travel/en/us-visas/visa-information-resources/photos.html' },
    ],
  },
  {
    id: 'uk-passport',
    name: 'United Kingdom — passport',
    widthMm: 35,
    heightMm: 45,
    printable: true,
    head: mm(29, 34, 45),
    headText: '29–34 mm',
    background: 'Plain cream or light grey',
    fill: GREY,
    digital: { widthPx: 900, heightPx: 1125, minWidthPx: 600, minKB: 50, maxKB: 10_240 },
    editing: 'Photos must be unaltered by computer software.',
    notes: ['Online applications say not to crop your photo: upload the original, uncropped file there.'],
    verified: 'read',
    sources: [
      { title: 'GOV.UK: printed photo requirements', url: 'https://www.gov.uk/photos-for-passports/photo-requirements' },
      { title: 'GOV.UK: digital photo rules', url: 'https://www.gov.uk/photos-for-passports/rules-for-digital-photos' },
    ],
  },
  {
    id: 'ca-passport',
    name: 'Canada — passport',
    widthMm: 50,
    heightMm: 70,
    printable: true,
    head: mm(31, 36, 70),
    headText: '31–36 mm',
    background: 'Plain white or light-coloured',
    fill: WHITE,
    digital: { widthPx: 1200, heightPx: 1800, minKB: 200, maxKB: 5120, head: { min: 0.45, max: 0.5 } },
    editing: 'The photo must not be altered in any way, including changing the background, cropping or AI tools.',
    notes: ['For online renewal Canada asks for the original camera file, so a copy made here is likely to be rejected.'],
    verified: 'read',
    sources: [{ title: 'Government of Canada: passport photos', url: 'https://www.canada.ca/en/immigration-refugees-citizenship/services/canadian-passports/photos.html' }],
  },
  {
    id: 'au-passport',
    name: 'Australia — passport',
    widthMm: 35,
    heightMm: 45,
    printable: true,
    head: mm(32, 36, 45),
    headText: '32–36 mm',
    background: 'Plain white or light grey',
    fill: WHITE,
    digital: null,
    editing: null,
    notes: ['35–40 mm wide and 45–50 mm high. Printed by dye sublimation on glossy paper of at least 200 gsm, not an inkjet.'],
    verified: 'search',
    sources: [{ title: 'Australian Passport Office: photo guidelines', url: 'https://www.passports.gov.au/PhotoGuidelines' }],
  },
  {
    id: 'in-passport',
    name: 'India — passport',
    widthMm: 35,
    heightMm: 45,
    printable: true,
    head: { min: 0.8, max: 0.85 },
    headText: 'Face fills 80–85% of the photo',
    background: 'Plain white',
    fill: WHITE,
    digital: { widthPx: 630, heightPx: 810, maxKB: 250 },
    editing: null,
    notes: ['The 250 KB limit and the 35 × 45 mm print size come from notices by Indian missions.'],
    verified: 'search',
    sources: [
      { title: 'Passport Seva: ICAO photo guidelines', url: 'https://portal5.passportindia.gov.in/Online/pdf/Guidelines_for_ICAO_Compliant_Photographs_for_Passport_Applications.pdf' },
      { title: 'Embassy of India, Rome: ICAO notice', url: 'https://www.indianembassyrome.gov.in/docs/1763445512Notice%20-%20ICAO.doc' },
    ],
  },
  {
    id: 'in-evisa',
    name: 'India — e-visa (online)',
    widthMm: 50,
    heightMm: 50,
    printable: false,
    head: null,
    headText: 'Whole head, from top of hair to chin, centred',
    background: 'Plain light-coloured or white',
    fill: WHITE,
    digital: { widthPx: 1000, heightPx: 1000, minWidthPx: 350, minKB: 10, maxKB: 1024 },
    editing: null,
    notes: ['Square JPEG, front view, eyes open, no spectacles, no shadows or border.'],
    verified: 'read',
    sources: [{ title: 'Indian e-Visa: photo requirements', url: 'https://indianvisaonline.gov.in/evisa/tvoa.html' }],
  },
  {
    id: 'schengen',
    name: 'Schengen visa / Germany',
    widthMm: 35,
    heightMm: 45,
    printable: true,
    head: mm(32, 36, 45),
    headText: '32–36 mm (70–80%)',
    background: 'Plain, light',
    fill: GREY,
    digital: null,
    editing: null,
    notes: ['Consulates differ on how recent the photo must be (3 or 6 months): check the one you apply to.'],
    verified: 'search',
    sources: [
      { title: 'German missions: visa photo instructions', url: 'https://kuwait.diplo.de/resource/blob/2079290/153d98a9ab09f4702a0d796b5000a6f6/pdf-bio-photo-data.pdf' },
      { title: 'France-Visas: frequently asked questions', url: 'https://france-visas.gouv.fr/en-US/web/france-visas/faq' },
    ],
  },
  {
    id: 'cn-visa',
    name: 'China — visa',
    widthMm: 33,
    heightMm: 48,
    printable: true,
    head: mm(28, 33, 48),
    headText: '28–33 mm',
    background: 'Plain white',
    fill: WHITE,
    digital: { widthPx: 354, heightPx: 472, minKB: 40, maxKB: 120 },
    editing: null,
    notes: ['The digital size has a different shape from the print; check the current upload portal.'],
    verified: 'unofficial',
    sources: [{ title: 'Secondary guide (not official)', url: 'https://www.chinavisamail.com/blog/china-visa-photo-requirements-sf-consulate-2026' }],
  },
  {
    id: 'jp-passport',
    name: 'Japan — passport',
    widthMm: 35,
    heightMm: 45,
    printable: true,
    head: mm(32, 36, 45),
    headText: '32–36 mm (34 ± 2)',
    background: 'Plain, light; white recommended',
    fill: WHITE,
    digital: null,
    editing: null,
    notes: ['No border. Write your name on the back of the print.'],
    verified: 'search',
    sources: [{ title: 'Ministry of Foreign Affairs of Japan: photo notice (Japanese)', url: 'https://www.mofa.go.jp/mofaj/files/100171389.pdf' }],
  },
  {
    id: 'nz-passport',
    name: 'New Zealand — passport',
    widthMm: 35,
    heightMm: 45,
    printable: true,
    head: { min: 0.7, max: 0.8 },
    headText: 'About 70–80% of the height',
    background: 'Plain and light (not confirmed: check the source)',
    fill: GREY,
    digital: { widthPx: 900, heightPx: 1200, minKB: 250, maxKB: 5120 },
    editing: null,
    notes: ['The application forms give the head, including hair, as 80% of the image height.'],
    verified: 'search',
    sources: [{ title: 'New Zealand Passports: passport photos', url: 'https://www.passports.govt.nz/passport-photos' }],
  },
  {
    id: 'ie-passport',
    name: 'Ireland — passport',
    widthMm: 35,
    heightMm: 45,
    printable: true,
    head: null,
    headText: 'Not stated; head to mid torso is asked for online',
    background: 'Plain and light (not confirmed: check the source)',
    fill: GREY,
    digital: { widthPx: 715, heightPx: 951, maxKB: 9216, head: { min: 0.4, max: 0.6 } },
    editing: null,
    notes: ['Prints may be from 35 × 45 mm up to 38 × 50 mm.'],
    verified: 'search',
    sources: [{ title: 'Ireland DFA: passport photo guidelines', url: 'https://www.ireland.ie/en/dfa/passports/photo-guidelines/' }],
  },
];
