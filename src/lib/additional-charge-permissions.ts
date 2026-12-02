import type { UserRole } from './types';

export function canRemoveAdditionalCharge(role: UserRole | null | undefined) {
  return role === 'admin' || role === 'tech';
}

function chargeIds(list: unknown): string[] {
  if (!Array.isArray(list)) throw new TypeError('La lista de cargos no es válida.');
  return list.map((charge) => {
    if (!charge || typeof charge !== 'object' || !Number.isSafeInteger(charge.id)) {
      throw new TypeError('Hay un cargo sin un identificador válido.');
    }
    return String(charge.id);
  });
}

export function removesAdditionalCharge(stored: unknown, next: unknown) {
  const before = chargeIds(typeof stored === 'string' ? JSON.parse(stored || '[]') ?? [] : stored ?? []);
  const counts = new Map<string, number>();
  for (const id of chargeIds(next)) counts.set(id, (counts.get(id) ?? 0) + 1);
  return before.some((id) => {
    const count = counts.get(id) ?? 0;
    counts.set(id, count - 1);
    return count === 0;
  });
}
