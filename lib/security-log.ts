/**
 * Structured JSON security event logger.
 * Never logs passwords, tokens, API keys, cookies, or full user prompts.
 */

export type SecurityEventType =
  | 'auth_missing'
  | 'auth_invalid'
  | 'login_failed'
  | 'login_succeeded'
  | 'signup_succeeded'
  | 'password_reset_succeeded'
  | 'password_reset_failed'
  | 'rate_limited'
  | 'ssrf_blocked'
  | 'upload_rejected'
  | 'ownership_denied'
  | 'prompt_injection_flagged';

const SENSITIVE_KEY_RE = /pass(word)?|token|secret|authorization|cookie|api[_-]?key|jwt|bearer|prompt|body|script/i;

function sanitizeMeta(meta: Record<string, unknown> | undefined): Record<string, string | number | boolean> {
  if (!meta) return {};
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (SENSITIVE_KEY_RE.test(key)) continue;
    if (typeof value === 'boolean' || typeof value === 'number') {
      if (Number.isFinite(Number(value))) out[key] = value;
    } else if (typeof value === 'string') {
      out[key] = value.replace(/[\r\n\u0000]+/g, ' ').slice(0, 120);
    }
  }
  return out;
}

export function logSecurityEvent(
  event: SecurityEventType,
  details?: {
    route?: string;
    ip?: string;
    userId?: string;
    reason?: string;
    meta?: Record<string, unknown>;
  }
): void {
  const entry = {
    ts: new Date().toISOString(),
    level: event === 'login_succeeded' || event === 'signup_succeeded' || event === 'password_reset_succeeded' ? 'info' : 'warn',
    category: 'security',
    event,
    ...(details?.route ? { route: details.route.slice(0, 120) } : {}),
    ...(details?.ip ? { ip: details.ip.slice(0, 64) } : {}),
    ...(details?.userId ? { userId: details.userId.slice(0, 64) } : {}),
    ...(details?.reason ? { reason: details.reason.replace(/[\r\n]+/g, ' ').slice(0, 120) } : {}),
    ...(details?.meta ? { meta: sanitizeMeta(details.meta) } : {}),
  };

  if (entry.level === 'warn') {
    console.warn(JSON.stringify(entry));
  } else {
    console.info(JSON.stringify(entry));
  }
}
