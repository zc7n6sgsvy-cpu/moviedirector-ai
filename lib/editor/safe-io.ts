import { createWriteStream } from 'fs';
import { mkdir, mkdtemp, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { isPublicHttpsUrl } from '@/lib/safe-url';
import { logSecurityEvent } from '@/lib/security-log';
import { newEditorId } from '@/lib/editor/ids';

export { newEditorId };

export const EDITOR_MAX_BYTES = 80 * 1024 * 1024;
export const EDITOR_MAX_DURATION_SEC = 10 * 60;
export const EDITOR_ALLOWED_MIME = new Set(['video/mp4', 'video/webm', 'video/quicktime', 'application/mp4']);
export const EDITOR_ALLOWED_EXT = /\.(mp4|webm|mov)$/i;
export const SAMPLE_CLIP_PUBLIC_PATH = '/editor/sample-clip.mp4';

const SAMPLE_ALLOWLIST = new Set(['/editor/sample-clip.mp4', '/generated/clip1.mp4', '/generated/alex-clip.mp4']);

export function editorWorkRoot(): string {
  return path.join(os.tmpdir(), 'md-editor');
}

export async function createEditorWorkDir(prefix = 'job'): Promise<string> {
  const root = editorWorkRoot();
  await mkdir(root, { recursive: true });
  return mkdtemp(path.join(root, `${prefix}-`));
}

export function isSafeEditorTempPath(filePath: string): boolean {
  const resolved = path.resolve(filePath);
  const root = path.resolve(editorWorkRoot());
  return resolved === root || resolved.startsWith(root + path.sep);
}

export function resolvePublicMediaPath(urlPath: string, publicDir: string): string | null {
  const clean = urlPath.split('?')[0];
  const generatedOk = clean.startsWith('/generated/') && EDITOR_ALLOWED_EXT.test(clean) && !clean.includes('..');
  if (!SAMPLE_ALLOWLIST.has(clean) && !generatedOk) return null;
  const resolved = path.resolve(publicDir, `.${clean}`);
  const root = path.resolve(publicDir);
  if (!resolved.startsWith(root + path.sep) && resolved !== root) return null;
  return resolved;
}

export function isAllowedEditorUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (SAMPLE_ALLOWLIST.has(trimmed.split('?')[0])) return true;
  if (trimmed.startsWith('/generated/') && EDITOR_ALLOWED_EXT.test(trimmed.split('?')[0])) {
    return !trimmed.includes('..');
  }
  return isPublicHttpsUrl(trimmed);
}

export function validateEditorUpload(file: { type?: string; size?: number; name?: string }): { ok: true } | { ok: false; error: string } {
  const size = Number(file.size || 0);
  if (!size) return { ok: false, error: 'Video file is required' };
  if (size > EDITOR_MAX_BYTES) return { ok: false, error: 'Video must be 80MB or smaller' };
  const mime = String(file.type || '').toLowerCase();
  const name = String(file.name || '');
  if (mime && !EDITOR_ALLOWED_MIME.has(mime) && mime !== 'application/octet-stream') {
    return { ok: false, error: 'Only MP4, WebM, or MOV uploads are allowed' };
  }
  if (name && !EDITOR_ALLOWED_EXT.test(name)) {
    return { ok: false, error: 'Only MP4, WebM, or MOV uploads are allowed' };
  }
  return { ok: true };
}

export async function writeUploadToWorkDir(workDir: string, bytes: Buffer, filename = 'source.mp4'): Promise<string> {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'source.mp4';
  const dest = path.join(/*turbopackIgnore: true*/ workDir, safeName);
  if (!isSafeEditorTempPath(dest) && !path.resolve(/*turbopackIgnore: true*/ dest).startsWith(path.resolve(/*turbopackIgnore: true*/ workDir))) {
    throw new Error('Refused to write outside the editor work directory');
  }
  await writeFile(dest, bytes);
  return dest;
}

export async function downloadHttpsToWorkDir(url: string, dest: string): Promise<void> {
  if (!isPublicHttpsUrl(url)) {
    logSecurityEvent('ssrf_blocked', { route: 'lib/editor/safe-io.downloadHttpsToWorkDir', reason: 'non_public_url' });
    throw new Error('Editor refused a non-public or non-https media URL');
  }
  const res = await fetch(url, { redirect: 'error' });
  if (!res.ok) throw new Error(`Download failed ${res.status}`);
  const length = Number(res.headers.get('content-length') || 0);
  if (length > EDITOR_MAX_BYTES) throw new Error('Remote video is larger than 80MB');
  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > EDITOR_MAX_BYTES) throw new Error('Remote video is larger than 80MB');
    await writeFile(dest, buf);
    return;
  }
  const reader = res.body.getReader();
  const writer = createWriteStream(dest);
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > EDITOR_MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        writer.destroy();
        throw new Error('Remote video is larger than 80MB');
      }
      if (!writer.write(value)) {
        await new Promise<void>((resolve) => writer.once('drain', resolve));
      }
    }
    await new Promise<void>((resolve, reject) => {
      writer.end((err?: Error | null) => (err ? reject(err) : resolve()));
    });
  } catch (err) {
    writer.destroy();
    throw err;
  }
}

