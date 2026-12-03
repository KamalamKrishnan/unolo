/**
 * Development seed. All data is fictional (example.com addresses, invented names).
 * Idempotent: safe to run repeatedly; it upserts by natural keys.
 *
 * Password for every seeded user comes from SEED_PASSWORD — never hard-coded.
 */
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/utils/crypto.js';
import { DEFAULT_ROLE_PERMISSIONS, DEFAULT_ROLE_SCOPE, MODULES, ROLE_LABELS, type BuiltInRole } from '@fieldops/shared';

const prisma = new PrismaClient();

const COMPANY_NAME = 'Northwind Field Services';

const USERS: { email: string; name: string; role: BuiltInRole }[] = [
  { email: 'admin@example.com', name: 'Meera Iyer', role: 'ADMIN' },
  { email: 'ops.lead@example.com', name: 'Rahul Bhatt', role: 'ADMIN' },
  { email: 'field.rep@example.com', name: 'Arjun Nair', role: 'MARKETING_PERSON' },
  { email: 'field.rep2@example.com', name: 'Diya Menon', role: 'MARKETING_PERSON' },
];

async function main() {
  const password = process.env.SEED_PASSWORD;
  if (!password || password.length < 8) throw new Error('Set SEED_PASSWORD (min 8 chars) before seeding.');
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed demo users in production.');

  const existing = await prisma.company.findFirst({ where: { name: COMPANY_NAME } });
  const company =
    existing ??
    (await prisma.company.create({ data: { name: COMPANY_NAME, plan: 'Standard', timezone: 'Asia/Kolkata', currency: 'INR', enabledModules: [...MODULES] } }));

  const roles: Record<BuiltInRole, string> = {} as Record<BuiltInRole, string>;
  for (const key of Object.keys(DEFAULT_ROLE_PERMISSIONS) as BuiltInRole[]) {
    const role = await prisma.role.upsert({
      where: { companyId_key: { companyId: company.id, key } },
      update: { permissions: DEFAULT_ROLE_PERMISSIONS[key], scope: DEFAULT_ROLE_SCOPE[key], name: ROLE_LABELS[key] },
      create: {
        companyId: company.id,
        key,
        name: ROLE_LABELS[key],
        description: key === 'ADMIN' ? 'Full access to every module and setting.' : 'Field staff: own attendance, tasks, clients, orders and expenses.',
        permissions: DEFAULT_ROLE_PERMISSIONS[key],
        scope: DEFAULT_ROLE_SCOPE[key],
      },
    });
    roles[key] = role.id;
  }

  const passwordHash = await hashPassword(password);
  for (const u of USERS) {
    await prisma.user.upsert({
      where: { emailNormalized: u.email.toLowerCase() },
      update: { name: u.name, roleId: roles[u.role], passwordHash, active: true, failedLoginCount: 0, lockedUntil: null, deletedAt: null },
      create: { companyId: company.id, roleId: roles[u.role], email: u.email, emailNormalized: u.email.toLowerCase(), name: u.name, passwordHash },
    });
  }

  console.log(`Seeded "${COMPANY_NAME}" with ${USERS.length} users: ${USERS.map((u) => `${u.email} (${ROLE_LABELS[u.role]})`).join(', ')}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
