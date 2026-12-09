-- CreateTable
CREATE TABLE "CompanySsoConfig" (
    "companyId" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "issuer" VARCHAR(255) NOT NULL,
    "clientId" VARCHAR(255) NOT NULL,
    "clientSecretEnc" TEXT NOT NULL,
    "allowedDomains" TEXT[],
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanySsoConfig_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "SsoDomain" (
    "domain" VARCHAR(255) NOT NULL,
    "companyId" UUID NOT NULL,

    CONSTRAINT "SsoDomain_pkey" PRIMARY KEY ("domain")
);

-- CreateIndex
CREATE INDEX "SsoDomain_companyId_idx" ON "SsoDomain"("companyId");

-- AddForeignKey
ALTER TABLE "CompanySsoConfig" ADD CONSTRAINT "CompanySsoConfig_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A domain row disappears with its company (no Prisma relation, so the FK is written by hand).
ALTER TABLE "SsoDomain" ADD CONSTRAINT "SsoDomain_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Domains are stored lower-case, without spaces.
ALTER TABLE "SsoDomain" ADD CONSTRAINT "SsoDomain_domain_check" CHECK ("domain" = lower("domain") AND "domain" ~ '^[a-z0-9.-]+\.[a-z]{2,}$');
ALTER TABLE "CompanySsoConfig" ADD CONSTRAINT "CompanySsoConfig_issuer_check" CHECK ("issuer" ~ '^https?://');
