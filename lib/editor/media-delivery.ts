import { createReadStream } from 'fs';
import { readFile, stat } from 'fs/promises';
import { put } from '@vercel/blob';

/**
 * Output delivery for rendered editor MP4s.
 *
 * Vercel serverless functions cap request and response bodies at about 4.5 MB.
 * A base64 JSON payload is ~4/3 the size of the raw file, so inline base64 is
 * only safe for small renders. deliverEditorOutput picks the best delivery:
 *   1. blob   - upload to Vercel Blob and return a public URL (when configured)
 *   2. base64 - inline base64 JSON (small files; full backward compatibility)
 *   3. stream - binary video/mp4 streamed straight from disk (large files)
 */

import { VERCEL_DIRECT_UPLOAD_THRESHOLD_BYTES, VERCEL_SAFE_INLINE_BYTES } from '@/lib/editor/delivery-limits';

export { VERCEL_DIRECT_UPLOAD_THRESHOLD_BYTES, VERCEL_SAFE_INLINE_BYTES };

export type EditorDeliveryMode = 'blob' | 'base64' | 'stream';

export type BlobPutLike = (
  pathname: string,
  body: Buffer,
  options: { access: 'public'; contentType?: string; addRandomSuffix?: boolean }
) => Promise<{ url: string }>;

export type EditorDelivery =
  | { mode: 'blob'; outputUrl: string; sizeBytes: number; mimeType: string }
  | { mode: 'base64'; outputBase64: string; sizeBytes: number; mimeType: string }
  | { mode: 'stream'; filePath: string; sizeBytes: number; mimeType: string };

export type DeliverEditorOutputInput = {
  filePath: string;
  filenamePrefix?: string;
  mimeType?: string;
  /** Force binary streaming for inline-sized files (e.g. ?delivery=stream or Accept: video/mp4). */
  preferStream?: boolean;
  /** Injectable uploader for tests. Defaults to @vercel/blob put when BLOB_READ_WRITE_TOKEN is set. */
  blobPut?: BlobPutLike;
};

export function blobStorageConfigured(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

export async function deliverEditorOutput(input: DeliverEditorOutputInput): Promise<EditorDelivery> {
  const mimeType = input.mimeType || 'video/mp4';
  const info = await stat(/*turbopackIgnore: true*/ input.filePath);
  const sizeBytes = info.size;
  const uploader: BlobPutLike | undefined =
    input.blobPut || (blobStorageConfigured() ? (put as unknown as BlobPutLike) : undefined);

  if (uploader) {
    try {
      const body = await readFile(/*turbopackIgnore: true*/ input.filePath);
      const prefix = (input.filenamePrefix || 'editor-output').replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 80);
      const blob = await uploader(`editor/${prefix}.mp4`, body, {
        access: 'public',
        contentType: mimeType,
        addRandomSuffix: true,
      });
      if (blob && typeof blob.url === 'string' && blob.url) {
        return { mode: 'blob', outputUrl: blob.url, sizeBytes, mimeType };
      }
    } catch {
      // Blob upload failed: fall through to inline or streamed delivery.
    }
  }

  if (sizeBytes <= VERCEL_SAFE_INLINE_BYTES && !input.preferStream) {
    const buf = await readFile(/*turbopackIgnore: true*/ input.filePath);
    return { mode: 'base64', outputBase64: buf.toString('base64'), sizeBytes, mimeType };
  }

  return { mode: 'stream', filePath: input.filePath, sizeBytes, mimeType };
}

/** True when the client asked for a binary MP4 stream. */
export function wantsStreamDelivery(req: { url: string; headers: { get(name: string): string | null } }): boolean {
  try {
    const url = new URL(req.url);
    if (url.searchParams.get('delivery') === 'stream') return true;
  } catch {
    // ignore malformed URLs
  }
  const accept = (req.headers.get('accept') || '').toLowerCase();
  return accept.split(',').some((part) => part.trim().split(';')[0] === 'video/mp4');
}

/**
 * Stream a rendered file as binary video/mp4. onDone runs exactly once after the
 * stream finishes, errors, or is cancelled, so callers can defer workDir cleanup
 * until the bytes have actually been sent.
 */
export function streamEditorFileResponse(opts: {
  filePath: string;
  sizeBytes: number;
  mimeType?: string;
  meta?: Record<string, unknown>;
  filename?: string;
  onDone?: () => void | Promise<void>;
}): Response {
  const nodeStream = createReadStream(/*turbopackIgnore: true*/ opts.filePath);
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    if (opts.onDone) void Promise.resolve(opts.onDone()).catch(() => undefined);
  };
  nodeStream.once('end', finish);
  nodeStream.once('close', finish);
  nodeStream.once('error', finish);

  // Pull-based so disk reads respect consumer backpressure instead of buffering the whole file.
  const iterator = nodeStream[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  const wrapped = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done: finished, value } = await iterator.next();
        if (finished) {
          controller.close();
          finish();
          return;
        }
        const chunk = value as Buffer;
        controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
      } catch (err) {
        finish();
        controller.error(err);
      }
    },
    async cancel() {
      nodeStream.destroy();
      finish();
    },
  });

  const headers = new Headers({
    'Content-Type': opts.mimeType || 'video/mp4',
    'Content-Length': String(opts.sizeBytes),
    'X-Editor-Delivery': 'stream',
    'Cache-Control': 'no-store',
  });
  if (opts.meta) headers.set('X-Editor-Meta', JSON.stringify(opts.meta));
  if (opts.filename) {
    headers.set('Content-Disposition', `inline; filename="${opts.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`);
  }
  return new Response(wrapped, { status: 200, headers });
}
