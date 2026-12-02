import { NextResponse } from 'next/server';
import { createRepairSession, REPAIR_SESSION_AGE, REPAIR_SESSION_COOKIE, REPAIR_SESSION_COOKIE_OPTIONS } from '@/lib/repair-session';
import type { UserRole } from '@/lib/types';

const HARDCODED: Record<string, { username: string; password: string; role: UserRole }> = {
  freddy:    { username: 'Freddy', password: '1234',     role: 'tech' },
  oscar:     { username: 'Oscar',  password: 'chachito', role: 'tech' },
  carlos:    { username: 'Carlos', password: '1234',     role: 'tech' },
  admin:     { username: 'admin',  password: 'admin',    role: 'admin' },
  caja:      { username: 'caja',   password: '1234',     role: 'caja' },
};

export async function POST(req: Request) {
  try {
    const { username, password } = await req.json();
    const key = username?.toLowerCase?.() ?? '';
    const hardcoded = HARDCODED[key];
    if (!hardcoded || hardcoded.password !== password) {
      return NextResponse.json({ error: 'Credenciales incorrectas' }, { status: 401 });
    }
    const response = NextResponse.json({ username: hardcoded.username, role: hardcoded.role });
    const session = createRepairSession(hardcoded.role);
    response.cookies.set(REPAIR_SESSION_COOKIE, session ?? '', {
      ...REPAIR_SESSION_COOKIE_OPTIONS,
      maxAge: session ? REPAIR_SESSION_AGE : 0,
    });
    return response;
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(REPAIR_SESSION_COOKIE, '', { ...REPAIR_SESSION_COOKIE_OPTIONS, maxAge: 0 });
  return response;
}
