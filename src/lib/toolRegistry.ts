import type { FunctionComponent } from 'preact';

import JsonFormatter from '../islands/JsonFormatter';
import RegexTester from '../islands/RegexTester';
import BaseConverterTool from '../islands/BaseConverterTool';
import UuidGenerator from '../islands/UuidGenerator';
import JwtDebugger from '../islands/JwtDebugger';
import HashGenerator from '../islands/HashGenerator';
import UrlTool from '../islands/UrlTool';
import TimestampConverter from '../islands/TimestampConverter';
import ColorConverter from '../islands/ColorConverter';
import DiffChecker from '../islands/DiffChecker';
import PasswordGenerator from '../islands/PasswordGenerator';
import QrCodeGenerator from '../islands/QrCodeGenerator';
import QrLinkChecker from '../islands/QrLinkChecker';
import CssGradientGenerator from '../islands/CssGradientGenerator';
import CssBoxShadowGenerator from '../islands/CssBoxShadowGenerator';
import UserAgentParser from '../islands/UserAgentParser';
import CronExplainer from '../islands/CronExplainer';
import DataFormatConverter from '../islands/DataFormatConverter';
import CidrCalculator from '../islands/CidrCalculator';
import SqlFormatter from '../islands/SqlFormatter';
import GraphqlTool from '../islands/GraphqlTool';
import ToonTool from '../islands/ToonTool';
import CodeImageGenerator from '../islands/CodeImageGenerator';
import TableViewer from '../islands/TableViewer';
import Asn1Decoder from '../islands/Asn1Decoder';
import OpenApiViewer from '../islands/OpenApiViewer';
import SqliteViewer from '../islands/SqliteViewer';
import ImageToText from '../islands/ImageToText';
import Minifier from '../islands/Minifier';
import ImageBase64Tool from '../islands/ImageBase64Tool';
import FakeDataGenerator from '../islands/FakeDataGenerator';
import UrlParser from '../islands/UrlParser';
import BcryptTool from '../islands/BcryptTool';
import XmlTool from '../islands/XmlTool';
import ImageCompressor from '../islands/ImageCompressor';
import SvgOptimizer from '../islands/SvgOptimizer';
import CurlCommandBuilder from '../islands/CurlCommandBuilder';
import ImageCropper from '../islands/ImageCropper';
import PassportPhotoMaker from '../islands/PassportPhotoMaker';
import ImageFormatConverter from '../islands/ImageFormatConverter';
import WordCounter from '../islands/WordCounter';
import CaseConverter from '../islands/CaseConverter';
import DuplicateLineRemover from '../islands/DuplicateLineRemover';
import TokenCounter from '../islands/TokenCounter';
import RobotsTxtGenerator from '../islands/RobotsTxtGenerator';
import BundleSizeChecker from '../islands/BundleSizeChecker';
import LoremIpsumGenerator from '../islands/LoremIpsumGenerator';
import SlugGenerator from '../islands/SlugGenerator';
import InvisibleCharInspector from '../islands/InvisibleCharInspector';
import MetaTagGenerator from '../islands/MetaTagGenerator';
import JsonToTypesConverter from '../islands/JsonToTypesConverter';
import MarkdownPreviewer from '../islands/MarkdownPreviewer';
import BrowserFingerprintInspector from '../islands/BrowserFingerprintInspector';
import FaviconGenerator from '../islands/FaviconGenerator';
import DockerRunComposeConverter from '../islands/DockerRunComposeConverter';
import BarcodeGenerator from '../islands/BarcodeGenerator';
import AsciiTableKeycodeInspector from '../islands/AsciiTableKeycodeInspector';
import CspBuilder from '../islands/CspBuilder';
import JsonLdGenerator from '../islands/JsonLdGenerator';
import SecurityTxtGenerator from '../islands/SecurityTxtGenerator';
import BackgroundRemover from '../islands/BackgroundRemover';
import FacePlateBlur from '../islands/FacePlateBlur';
import ImageUpscaler from '../islands/ImageUpscaler';
import ChmodCalculator from '../islands/ChmodCalculator';
import ColorPaletteGenerator from '../islands/ColorPaletteGenerator';
import CronGenerator from '../islands/CronGenerator';
import AsciiArtGenerator from '../islands/AsciiArtGenerator';
import MermaidDiagramGenerator from '../islands/MermaidDiagramGenerator';
import TextBannerGenerator from '../islands/TextBannerGenerator';
import PdfCompressor from '../islands/PdfCompressor';
import MergePdf from '../islands/MergePdf';
import PdfImageExtractor from '../islands/PdfImageExtractor';
import PdfToImage from '../islands/PdfToImage';
import ImageToPdf from '../islands/ImageToPdf';
import SplitPdf from '../islands/SplitPdf';
import OrganizePdf from '../islands/OrganizePdf';
import ProtectPdf from '../islands/ProtectPdf';
import UnlockPdf from '../islands/UnlockPdf';
import PdfToWord from '../islands/PdfToWord';
import PdfToMarkdown from '../islands/PdfToMarkdown';
import PdfToText from '../islands/PdfToText';
import RedactPdf from '../islands/RedactPdf';
import PdfMetadata from '../islands/PdfMetadata';
import AesEncryptDecrypt from '../islands/AesEncryptDecrypt';
import RsaEncryptDecrypt from '../islands/RsaEncryptDecrypt';
import PhishingEmailChecker from '../islands/PhishingEmailChecker';
import SecurityHeadersAnalyzer from '../islands/SecurityHeadersAnalyzer';
import TotpGenerator from '../islands/TotpGenerator';
import CertificateDecoder from '../islands/CertificateDecoder';
import TimezoneConverter from '../islands/TimezoneConverter';
import DateCalculator from '../islands/DateCalculator';
import IsoDurationParser from '../islands/IsoDurationParser';
import GraphvizRenderer from '../islands/GraphvizRenderer';
import SqlToErDiagram from '../islands/SqlToErDiagram';
import OgImageGenerator from '../islands/OgImageGenerator';
import GeoJsonViewer from '../islands/GeoJsonViewer';
import MapProjectionExplorer from '../islands/MapProjectionExplorer';
import CoordinateConverter from '../islands/CoordinateConverter';
import DistanceBearingCalculator from '../islands/DistanceBearingCalculator';
import ChoroplethMapMaker from '../islands/ChoroplethMapMaker';
import CountrySizeComparison from '../islands/CountrySizeComparison';
import PhotoLocationMap from '../islands/PhotoLocationMap';
import AntipodeMap from '../islands/AntipodeMap';
import DayNightSunMap from '../islands/DayNightSunMap';
import DisputedBordersMap from '../islands/DisputedBordersMap';
import SolarEclipseMap from '../islands/SolarEclipseMap';

/**
 * Maps a content-collection slug to the island that renders that tool.
 *
 * This is the one place adding a tool touches shared code. Everything else about a
 * tool lives in its own three files (logic, island, content), so tools stay isolated
 * from each other.
 */
const REGISTRY: Record<string, FunctionComponent> = {
  'json-formatter': JsonFormatter,
  'regex-tester': RegexTester,
  'base-encode-decode': BaseConverterTool,
  'uuid-generator': UuidGenerator,
  'jwt-decoder': JwtDebugger,
  'hash-generator': HashGenerator,
  'url-encode-decode': UrlTool,
  'timestamp-converter': TimestampConverter,
  'color-converter': ColorConverter,
  'diff-checker': DiffChecker,
  'password-generator': PasswordGenerator,
  'qr-code-generator': QrCodeGenerator,
  'qr-code-link-checker': QrLinkChecker,
  'css-gradient-generator': CssGradientGenerator,
  'css-box-shadow-generator': CssBoxShadowGenerator,
  'user-agent-parser': UserAgentParser,
  'cron-expression-explainer': CronExplainer,
  'data-format-converter': DataFormatConverter,
  'cidr-subnet-calculator': CidrCalculator,
  'sql-formatter': SqlFormatter,
  'graphql-tools': GraphqlTool,
  'toon-converter': ToonTool,
  'code-image-generator': CodeImageGenerator,
  'csv-excel-viewer': TableViewer,
  'asn1-decoder': Asn1Decoder,
  'openapi-viewer': OpenApiViewer,
  'sqlite-viewer': SqliteViewer,
  'image-to-text': ImageToText,
  'html-css-js-minifier': Minifier,
  'image-base64-converter': ImageBase64Tool,
  'fake-data-generator': FakeDataGenerator,
  'url-parser': UrlParser,
  'bcrypt-generator': BcryptTool,
  'xml-formatter': XmlTool,
  'image-compressor': ImageCompressor,
  'svg-optimizer': SvgOptimizer,
  'curl-command-builder': CurlCommandBuilder,
  'image-cropper': ImageCropper,
  'passport-photo-maker': PassportPhotoMaker,
  'image-format-converter': ImageFormatConverter,
  'word-counter': WordCounter,
  'case-converter': CaseConverter,
  'duplicate-line-remover': DuplicateLineRemover,
  'llm-token-counter': TokenCounter,
  'robots-txt-generator': RobotsTxtGenerator,
  'bundle-size-checker': BundleSizeChecker,
  'lorem-ipsum-generator': LoremIpsumGenerator,
  'slug-generator': SlugGenerator,
  'invisible-char-inspector': InvisibleCharInspector,
  'meta-tag-generator': MetaTagGenerator,
  'json-to-types': JsonToTypesConverter,
  'markdown-previewer': MarkdownPreviewer,
  'browser-fingerprint-inspector': BrowserFingerprintInspector,
  'favicon-generator': FaviconGenerator,
  'docker-run-compose-converter': DockerRunComposeConverter,
  'barcode-generator': BarcodeGenerator,
  'ascii-unicode-keycode-inspector': AsciiTableKeycodeInspector,
  'csp-header-builder': CspBuilder,
  'json-ld-generator': JsonLdGenerator,
  'security-txt-generator': SecurityTxtGenerator,
  'background-remover': BackgroundRemover,
  'face-plate-blur': FacePlateBlur,
  'image-upscaler': ImageUpscaler,
  'chmod-calculator': ChmodCalculator,
  'color-palette-generator': ColorPaletteGenerator,
  'cron-expression-generator': CronGenerator,
  'ascii-art-generator': AsciiArtGenerator,
  'mermaid-diagram-generator': MermaidDiagramGenerator,
  'ascii-text-banner-generator': TextBannerGenerator,
  'pdf-compressor': PdfCompressor,
  'merge-pdf': MergePdf,
  'pdf-image-extractor': PdfImageExtractor,
  'pdf-to-image': PdfToImage,
  'image-to-pdf': ImageToPdf,
  'split-pdf': SplitPdf,
  'organize-pdf': OrganizePdf,
  'protect-pdf': ProtectPdf,
  'unlock-pdf': UnlockPdf,
  'pdf-to-word': PdfToWord,
  'pdf-to-markdown': PdfToMarkdown,
  'pdf-to-text': PdfToText,
  'redact-pdf': RedactPdf,
  'pdf-metadata': PdfMetadata,
  'aes-encrypt-decrypt': AesEncryptDecrypt,
  'rsa-encrypt-decrypt': RsaEncryptDecrypt,
  'phishing-email-checker': PhishingEmailChecker,
  'security-headers-analyzer': SecurityHeadersAnalyzer,
  'totp-generator': TotpGenerator,
  'x509-certificate-decoder': CertificateDecoder,
  'timezone-converter': TimezoneConverter,
  'date-calculator': DateCalculator,
  'iso-duration-parser': IsoDurationParser,
  'graphviz-diagram-generator': GraphvizRenderer,
  'sql-to-er-diagram': SqlToErDiagram,
  'open-graph-image-generator': OgImageGenerator,
  'geojson-viewer': GeoJsonViewer,
  'map-projection-explorer': MapProjectionExplorer,
  'coordinate-converter': CoordinateConverter,
  'distance-bearing-calculator': DistanceBearingCalculator,
  'choropleth-map-maker': ChoroplethMapMaker,
  'country-size-comparison': CountrySizeComparison,
  'photo-location-map': PhotoLocationMap,
  'antipode-map': AntipodeMap,
  'day-night-map': DayNightSunMap,
  'disputed-borders-map': DisputedBordersMap,
  'solar-eclipse-map': SolarEclipseMap,
};

/**
 * Looks up a tool's island.
 *
 * Throws at build time rather than rendering a blank page: a content file with no
 * matching island is a mistake we want to hear about during `astro build`, not from
 * a visitor staring at an empty tool.
 */
export function islandFor(slug: string): FunctionComponent {
  const component = REGISTRY[slug];
  if (!component) {
    throw new Error(
      `No island registered for tool "${slug}". Add it to src/lib/toolRegistry.ts.`
    );
  }
  return component;
}

export const registeredSlugs = (): string[] => Object.keys(REGISTRY);
