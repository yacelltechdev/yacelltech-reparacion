import { createHmac, timingSafeEqual } from 'node:crypto';
import type { UserRole } from './types';

export const REPAIR_SESSION_COOKIE = 'yacell_repair_session';
export const REPAIR_SESSION_AGE = 12 * 60 * 60;
export const REPAIR_SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  path: '/api/repairs',
} as const;

function signature(payload: string) {
  const secret = process.env.REPAIR_SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return null;
  return createHmac('sha256', secret).update('yacell-repair-session-v1.').update(payload).digest('base64url');
}

export function createRepairSession(role: UserRole): string | null {
  const payload = Buffer.from(JSON.stringify({ role, expires: Date.now() + REPAIR_SESSION_AGE * 1000 })).toString('base64url');
  const sig = signature(payload);
  return sig ? `${payload}.${sig}` : null;
}

export function getRepairSessionRole(req: Request): UserRole | null {
  const token = req.headers.get('cookie')?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(REPAIR_SESSION_COOKIE + '='))?.slice(REPAIR_SESSION_COOKIE.length + 1);
  if (!token || token.length > 512) return null;
  const [payload, sig, extra] = token.split('.');
  if (!payload || !sig || extra !== undefined) return null;
  const expected = signature(payload);
  if (!expected) return null;
  const actualBytes = Buffer.from(sig);
  const expectedBytes = Buffer.from(expected);
  if (actualBytes.length !== expectedBytes.length || !timingSafeEqual(actualBytes, expectedBytes)) return null;

  try {
    const { role, expires } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!Number.isSafeInteger(expires) || expires <= Date.now()) return null;
    return role === 'admin' || role === 'tech' || role === 'caja' ? role : null;
  } catch {
    return null;
  }
}
