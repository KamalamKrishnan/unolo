-- Uniqueness among non-deleted employees only, so a deleted employee's email or ID can be reused.
-- (Prisma cannot express partial indexes; they live here and are relied on by employees.service.ts.)
CREATE UNIQUE INDEX "Employee_company_email_active_key" ON "Employee" ("companyId", "emailNormalized") WHERE "deletedAt" IS NULL;
CREATE UNIQUE INDEX "Employee_company_internalId_active_key" ON "Employee" ("companyId", "internalId") WHERE "deletedAt" IS NULL AND "internalId" IS NOT NULL;
