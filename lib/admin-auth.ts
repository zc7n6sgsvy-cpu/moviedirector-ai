import { secretsEqual } from '@/lib/input';

/**
 * Existing ops admin gate: Authorization: Bearer <ADMIN_GRANT_KEY or ADMIN_OPS_TOKEN>.
 */
export function requireAdminOps(req: Request): boolean {
  const opsKey = process.env.ADMIN_GRANT_KEY || process.env.ADMIN_OPS_TOKEN || '';
  const auth = req.headers.get('authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  return Boolean(opsKey && secretsEqual(bearer, opsKey));
}
