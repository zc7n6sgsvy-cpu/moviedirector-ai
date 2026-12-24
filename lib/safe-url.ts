/**
 * Public media and click-through URLs must be https.
 * Blocks javascript:, data:, blob:, and plain http mixed-content links.
 */

const BLOCKED_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]', 'metadata.google.internal']);

function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return false;
  const nums = parts.map((part) => Number(part));
  if (nums.some((n) => n < 0 || n > 255)) return true; // malformed numeric IPv4
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isNonCanonicalIpv4(host: string): boolean {
  // Reject integer (2130706433), hex (0x7f000001), or octal/short IPv4 forms
  if (/^0x[0-9a-f]+$/i.test(host)) return true;
  if (/^\d+$/.test(host)) return true;
  if (/^\d+\.\d+$/.test(host) || /^\d+\.\d+\.\d+$/.test(host)) return true;
  return false;
}

function isPrivateIpv6(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host.includes(':')) return false;
  if (host === '::' || host === '::1') return true;
  // IPv4-mapped IPv6 e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1
  const mapped = host.match(/^::ffff:(.+)$/);
  if (mapped) {
    const tail = mapped[1];
    if (tail.includes('.')) return isPrivateIpv4(tail);
    return true;
  }
  // ULA (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
  if (/^(fc|fd|fe8|fe9|fea|feb|ff)/i.test(host)) return true;
  return false;
}

export function isPublicHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host || BLOCKED_HOSTS.has(host)) return false;
  if (host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (isNonCanonicalIpv4(host)) return false;
  if (isPrivateIpv4(host)) return false;
  if (isPrivateIpv6(host)) return false;
  return true;
}

export function isPublicHttpsUrl(value: unknown): value is string {
  if (!isHttpsUrl(value)) return false;
  try {
    const parsed = new URL(value.trim());
    return isPublicHost(parsed.hostname);
  } catch {
    return false;
  }
}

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
