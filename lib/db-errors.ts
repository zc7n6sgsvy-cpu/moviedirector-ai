export function isDbUnavailable(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err || '');
  return /MONGODB|mongo|ServerSelection|whitelist|ECONNREFUSED|ENOTFOUND|MongoParseError/i.test(message);
}

export function dbUnavailablePayload(action = 'load this page') {
  return {
    error: `Database unavailable. Could not ${action}. Try again in a moment.`,
    code: 'DB_ERROR' as const,
    degraded: true as const,
  };
}
