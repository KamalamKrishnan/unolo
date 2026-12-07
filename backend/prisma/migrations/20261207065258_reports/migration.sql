-- CreateTable
CREATE TABLE "ReportFolder" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportFolder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomReport" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "folderId" UUID,
    "name" VARCHAR(80) NOT NULL,
    "description" VARCHAR(255),
    "reportKey" VARCHAR(40) NOT NULL,
    "columns" TEXT[],
    "filters" JSONB NOT NULL,
    "rangePreset" VARCHAR(12) NOT NULL,
    "format" VARCHAR(4) NOT NULL DEFAULT 'xlsx',
    "createdById" UUID,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportSchedule" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "reportKey" VARCHAR(40),
    "customReportId" UUID,
    "filters" JSONB NOT NULL,
    "rangePreset" VARCHAR(12) NOT NULL,
    "format" VARCHAR(4) NOT NULL DEFAULT 'xlsx',
    "frequency" VARCHAR(8) NOT NULL,
    "weekday" SMALLINT,
    "monthDay" SMALLINT,
    "time" VARCHAR(5) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "nextRunAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportRun" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "scheduleId" UUID NOT NULL,
    "trigger" VARCHAR(8) NOT NULL,
    "status" VARCHAR(10) NOT NULL,
    "fromDate" DATE NOT NULL,
    "toDate" DATE NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "rowCount" INTEGER,
    "fileName" VARCHAR(160),
    "mime" VARCHAR(100),
    "size" INTEGER,
    "content" BYTEA,
    "error" VARCHAR(500),
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "ReportRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReportFolder_companyId_name_key" ON "ReportFolder"("companyId", "name");

-- CreateIndex
CREATE INDEX "CustomReport_folderId_idx" ON "CustomReport"("folderId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomReport_companyId_name_key" ON "CustomReport"("companyId", "name");

-- CreateIndex
CREATE INDEX "ReportSchedule_companyId_ownerId_idx" ON "ReportSchedule"("companyId", "ownerId");

-- CreateIndex
CREATE INDEX "ReportSchedule_active_nextRunAt_idx" ON "ReportSchedule"("active", "nextRunAt");

-- CreateIndex
CREATE INDEX "ReportRun_scheduleId_startedAt_idx" ON "ReportRun"("scheduleId", "startedAt");

-- CreateIndex
CREATE INDEX "ReportRun_expiresAt_idx" ON "ReportRun"("expiresAt");

-- AddForeignKey
ALTER TABLE "ReportFolder" ADD CONSTRAINT "ReportFolder_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomReport" ADD CONSTRAINT "CustomReport_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomReport" ADD CONSTRAINT "CustomReport_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "ReportFolder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_customReportId_fkey" FOREIGN KEY ("customReportId") REFERENCES "CustomReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportRun" ADD CONSTRAINT "ReportRun_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportRun" ADD CONSTRAINT "ReportRun_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "ReportSchedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Integrity rules the API also enforces.
ALTER TABLE "CustomReport" ADD CONSTRAINT "CustomReport_format_check" CHECK ("format" IN ('xlsx', 'csv'));
ALTER TABLE "CustomReport" ADD CONSTRAINT "CustomReport_columns_check" CHECK (cardinality("columns") BETWEEN 1 AND 60);
ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_format_check" CHECK ("format" IN ('xlsx', 'csv'));
ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_source_check" CHECK (("reportKey" IS NULL) <> ("customReportId" IS NULL));
ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_frequency_check" CHECK (
  ("frequency" = 'daily') OR
  ("frequency" = 'weekly' AND "weekday" BETWEEN 0 AND 6) OR
  ("frequency" = 'monthly' AND "monthDay" BETWEEN 1 AND 31)
);
ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_time_check" CHECK ("time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
ALTER TABLE "ReportRun" ADD CONSTRAINT "ReportRun_trigger_check" CHECK ("trigger" IN ('schedule', 'manual'));
ALTER TABLE "ReportRun" ADD CONSTRAINT "ReportRun_status_check" CHECK ("status" IN ('running', 'succeeded', 'failed'));
ALTER TABLE "ReportRun" ADD CONSTRAINT "ReportRun_range_check" CHECK ("fromDate" <= "toDate");

-- Built-in Marketing Person roles gain reports on their own and their reportees' data
-- (DEFAULT_ROLE_PERMISSIONS). Roles that already have any reports permission are left as they are.
UPDATE "Role"
SET "permissions" = "permissions" || ARRAY['reports:view', 'reports:export', 'reports:create']
WHERE "key" = 'MARKETING_PERSON' AND NOT ("permissions" && ARRAY['reports:view', 'reports:export', 'reports:create']);
