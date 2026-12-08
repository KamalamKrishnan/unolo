import { Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../../db.js';
import { badRequest } from '../../utils/errors.js';

/** Up to four search words; every word must match one of the fields. */
export function searchWords(search: string) {
  return search.trim().split(/\s+/).filter(Boolean).slice(0, 4);
}

/** "field:dir" → [field, dir], falling back to name:asc for unknown fields. */
export function sortOf<T extends string>(sort: string | undefined, allowed: readonly T[]): [T, 'asc' | 'desc'] {
  const [f, d] = (sort ?? 'name:asc').split(':');
  return [(allowed as readonly string[]).includes(f ?? '') ? (f as T) : allowed[0]!, d === 'desc' ? 'desc' : 'asc'];
}

export async function userNames(ids: (string | null)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map<string, string>();
  return new Map((await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
}

/** Unique-code races surface as P2002 from the partial unique index; report them on the field. */
export async function withCodeGuard<T>(field: string, label: string, fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw badRequest(`That ${label} is already used.`, { [field]: 'Already used' });
    throw e;
  }
}

export const iso = (d: Date) => d.toISOString();
export const phoneOf = (r: { countryCode: string | null; contactNumber: string | null }) => (r.contactNumber ? `${r.countryCode ?? ''} ${r.contactNumber}`.trim() : '');
