-- CreateTable
CREATE TABLE "Client" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "code" VARCHAR(45),
    "visibility" VARCHAR(10) NOT NULL DEFAULT 'everyone',
    "visibleTeamIds" UUID[],
    "visibleEmployeeIds" UUID[],
    "contactName" VARCHAR(60),
    "countryCode" VARCHAR(5),
    "contactNumber" VARCHAR(15),
    "email" VARCHAR(60),
    "address" VARCHAR(255),
    "city" VARCHAR(60),
    "state" VARCHAR(60),
    "country" VARCHAR(60),
    "pincode" VARCHAR(10),
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "radius" INTEGER NOT NULL DEFAULT 100,
    "canOverrideAddress" BOOLEAN NOT NULL DEFAULT false,
    "category" VARCHAR(50),
    "description" VARCHAR(500),
    "createdById" UUID,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Client_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Site" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "code" VARCHAR(45),
    "siteTypeId" UUID,
    "address" VARCHAR(255),
    "city" VARCHAR(60),
    "pincode" VARCHAR(10),
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "radius" INTEGER NOT NULL DEFAULT 100,
    "email" VARCHAR(60),
    "description" VARCHAR(500),
    "contactName" VARCHAR(60),
    "countryCode" VARCHAR(5),
    "contactNumber" VARCHAR(15),
    "createdById" UUID,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Site_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Geofence" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "purpose" VARCHAR(12) NOT NULL,
    "address" VARCHAR(255),
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "radius" INTEGER NOT NULL DEFAULT 300,
    "description" VARCHAR(500),
    "createdById" UUID,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Geofence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Client_companyId_name_idx" ON "Client"("companyId", "name");

-- CreateIndex
CREATE INDEX "Client_companyId_category_idx" ON "Client"("companyId", "category");

-- CreateIndex
CREATE INDEX "Client_companyId_city_idx" ON "Client"("companyId", "city");

-- CreateIndex
CREATE INDEX "Site_companyId_name_idx" ON "Site"("companyId", "name");

-- CreateIndex
CREATE INDEX "Site_siteTypeId_idx" ON "Site"("siteTypeId");

-- CreateIndex
CREATE INDEX "Geofence_companyId_purpose_idx" ON "Geofence"("companyId", "purpose");

-- AddForeignKey
ALTER TABLE "Client" ADD CONSTRAINT "Client_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Site" ADD CONSTRAINT "Site_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Site" ADD CONSTRAINT "Site_siteTypeId_fkey" FOREIGN KEY ("siteTypeId") REFERENCES "SiteType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Geofence" ADD CONSTRAINT "Geofence_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Client ID and Site ID are unique per company among live records (Prisma can't express partial indexes).
CREATE UNIQUE INDEX "Client_companyId_code_key" ON "Client"("companyId", "code") WHERE "code" IS NOT NULL AND "deletedAt" IS NULL;
CREATE UNIQUE INDEX "Site_companyId_code_key" ON "Site"("companyId", "code") WHERE "code" IS NOT NULL AND "deletedAt" IS NULL;
