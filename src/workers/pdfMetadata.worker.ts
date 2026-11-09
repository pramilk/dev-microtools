import type { MetadataEdit, MetadataInspection, MetadataOutput } from '../lib/tools/pdfMetadata';
import { buildSamplePdf, editMetadata, inspectMetadata } from '../lib/tools/pdfMetadataEngine';
import { listenForRequests, type WorkerScope } from './workerGlue';

/**
 * PDF Metadata's pdf-lib work runs here, off the main thread, so a large PDF doesn't freeze the
 * page. The worker is only created when the first file is chosen. Stateless, like the other PDF
 * workers: every request carries the file's bytes, so the handler is a pure function its unit
 * test can call directly.
 */
export type PdfMetadataWorkerRequest =
  | { kind: 'inspect'; bytes: Uint8Array }
  | { kind: 'edit'; bytes: Uint8Array; edit: MetadataEdit }
  | { kind: 'sample' };

export type PdfMetadataWorkerResult =
  | { kind: 'inspect'; ok: true; info: MetadataInspection }
  | { kind: 'inspect'; ok: false; error: string }
  | { kind: 'edit'; ok: true; output: MetadataOutput }
  | { kind: 'edit'; ok: false; error: string }
  | { kind: 'sample'; bytes: Uint8Array };

export async function handlePdfMetadataRequest(request: PdfMetadataWorkerRequest): Promise<PdfMetadataWorkerResult> {
  switch (request.kind) {
    case 'inspect': {
      const result = await inspectMetadata(request.bytes);
      return result.ok ? { kind: 'inspect', ok: true, info: result.value } : { kind: 'inspect', ok: false, error: result.error };
    }
    case 'edit': {
      const result = await editMetadata(request.bytes, request.edit);
      return result.ok ? { kind: 'edit', ok: true, output: result.value } : { kind: 'edit', ok: false, error: result.error };
    }
    case 'sample':
      return { kind: 'sample', bytes: await buildSamplePdf() };
  }
}

declare const self: WorkerScope<PdfMetadataWorkerRequest, PdfMetadataWorkerResult>;
listenForRequests(self, handlePdfMetadataRequest);
