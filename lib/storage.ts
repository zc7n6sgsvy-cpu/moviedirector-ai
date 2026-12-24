import { put } from '@vercel/blob';
import { isPublicHttpsUrl } from '@/lib/safe-url';
import { logSecurityEvent } from '@/lib/security-log';

const MAX_REMOTE_ASSET_BYTES = 80 * 1024 * 1024;

export async function persistRemoteAsset(
  sourceUrl: string,
  filename: string
): Promise<{ url: string; persisted: boolean }> {
  if (!isPublicHttpsUrl(sourceUrl)) {
    logSecurityEvent('ssrf_blocked', { route: 'lib/storage.persistRemoteAsset', reason: 'non_public_url' });
    throw new Error('Refusing to persist a non-public or non-https asset URL');
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return { url: sourceUrl, persisted: false };
  }

  const response = await fetch(sourceUrl, { redirect: 'error' });
  if (!response.ok) {
    throw new Error(`Failed to download asset: ${response.status}`);
  }

  const declaredLen = Number(response.headers.get('content-length') || 0);
  if (declaredLen > MAX_REMOTE_ASSET_BYTES) {
    throw new Error('Remote asset exceeds the 80MB limit');
  }

  const contentType = response.headers.get('content-type') || 'application/octet-stream';
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_REMOTE_ASSET_BYTES) {
    throw new Error('Remote asset exceeds the 80MB limit');
  }

  const blob = await put(filename, buffer, {
    access: 'public',
    contentType,
    addRandomSuffix: true,
  });

  return { url: blob.url, persisted: true };
}

export async function persistBufferAsset(
  buffer: Buffer,
  filename: string,
  contentType: string
): Promise<{ url: string; persisted: boolean }> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    throw new Error('BLOB_READ_WRITE_TOKEN is required to persist a master render');
  }
  const blob = await put(filename, buffer, {
    access: 'public',
    contentType,
    addRandomSuffix: true,
  });
  return { url: blob.url, persisted: true };
}
