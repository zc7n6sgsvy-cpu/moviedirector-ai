/**
 * Public media and click-through URLs must be https.
 * Blocks javascript:, data:, blob:, and plain http mixed-content links.
 */

const BLOCKED_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1']);

export function isHttpsUrl(value: unknown, opts?: { allowHttpLocal?: boolean }): value is string {
  if (typeof value !== 'string') return false;
  const raw = value.trim();
  if (!raw || raw.length > 2000) return false;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) return false;
  if (parsed.protocol === 'https:') {
    if (BLOCKED_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    return true;
  }
  if (opts?.allowHttpLocal && parsed.protocol === 'http:') {
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  }
  return false;
}

export function sanitizeHttpsUrl(value: unknown, maxLen = 500): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().slice(0, maxLen);
  return isHttpsUrl(trimmed) ? trimmed : undefined;
}

export function sanitizeHttpsUrlList(value: unknown, maxItems: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const url = sanitizeHttpsUrl(item, 2000);
    if (!url) continue;
    if (!out.includes(url)) out.push(url);
    if (out.length >= maxItems) break;
  }
  return out;
}

/** Escape a validated https URL for use inside CSS `url("...")`. */
export function cssUrlValue(value: unknown): string | undefined {
  const url = sanitizeHttpsUrl(value, 500);
  if (!url) return undefined;
  return url.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}
