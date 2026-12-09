/**
 * Production first-run: creates the first company, its built-in roles and one admin login, then prints
 * a one-time invite link for that admin to set their own password. No password is ever passed in or stored
 * in plain text. Refuses to run if the email is already registered, so it is safe to re-run by mistake.
 *
 *   BOOTSTRAP_COMPANY_NAME="Acme Field Services" BOOTSTRAP_ADMIN_EMAIL=ops@acme.example \
 *   BOOTSTRAP_ADMIN_NAME="Ops Admin" node dist/scripts/bootstrap.js
 *
 * Optional: BOOTSTRAP_TIMEZONE (IANA, default Asia/Kolkata), BOOTSTRAP_CURRENCY (ISO 4217, default INR).
 */
import { z } from 'zod';
import { DEFAULT_ROLE_PERMISSIONS, DEFAULT_ROLE_SCOPE, MODULES, ROLE_LABELS, type BuiltInRole } from '@fieldops/shared';
import { prisma } from '../db.js';
import { createInvite, unusablePasswordHash } from '../services/invites.js';

/** Same check as Settings → Account: accepts IANA aliases such as Asia/Kolkata, which ICU lists as Asia/Calcutta. */
function isTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const input = z
  .object({
    BOOTSTRAP_COMPANY_NAME: z.string().trim().min(2).max(100),
    BOOTSTRAP_ADMIN_EMAIL: z.email().max(60).transform((v) => v.trim()),
    BOOTSTRAP_ADMIN_NAME: z.string().trim().min(2).max(120),
    BOOTSTRAP_TIMEZONE: z.string().default('Asia/Kolkata').refine(isTimeZone, 'Unknown IANA time zone'),
    BOOTSTRAP_CURRENCY: z.string().regex(/^[A-Z]{3}$/).default('INR'),
  })
  .safeParse(process.env);

async function main() {
  if (!input.success) {
    console.error('Bootstrap settings are missing or invalid:\n' + input.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n'));
    process.exitCode = 1;
    return;
  }
  const v = input.data;
  const emailNormalized = v.BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
  if (await prisma.user.findUnique({ where: { emailNormalized }, select: { id: true } })) {
    console.error('A login with this email already exists; nothing was changed.');
    process.exitCode = 1;
    return;
  }
  const admin = await prisma.$transaction(async (tx) => {
    const company = await tx.company.create({ data: { name: v.BOOTSTRAP_COMPANY_NAME, timezone: v.BOOTSTRAP_TIMEZONE, currency: v.BOOTSTRAP_CURRENCY, enabledModules: [...MODULES] } });
    let adminRoleId = '';
    for (const key of Object.keys(DEFAULT_ROLE_PERMISSIONS) as BuiltInRole[]) {
      const role = await tx.role.create({
        data: { companyId: company.id, key, name: ROLE_LABELS[key], permissions: DEFAULT_ROLE_PERMISSIONS[key], scope: DEFAULT_ROLE_SCOPE[key] },
      });
      if (key === 'ADMIN') adminRoleId = role.id;
    }
    return tx.user.create({
      data: { companyId: company.id, roleId: adminRoleId, email: v.BOOTSTRAP_ADMIN_EMAIL, emailNormalized, name: v.BOOTSTRAP_ADMIN_NAME, passwordHash: await unusablePasswordHash() },
      select: { id: true, email: true },
    });
  });
  const url = await createInvite(admin);
  // Printed once for the operator; it is not logged elsewhere. It expires like any invite.
  console.log(`Company and admin created. Send this one-time link to ${admin.email} to set a password:\n${url}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
