-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "imageFileId" UUID;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "clientId" UUID,
ADD COLUMN     "pjpRequestId" UUID;

-- AlterTable
ALTER TABLE "TeamAttendanceSettings" ADD COLUMN     "autoPunchOutAfterShiftMinutes" INTEGER,
ADD COLUMN     "halfDayIfLateByMinutes" INTEGER;

-- CreateTable
CREATE TABLE "StoredFile" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "uploadedById" UUID,
    "purpose" VARCHAR(30) NOT NULL,
    "entityType" VARCHAR(20),
    "entityId" UUID,
    "name" VARCHAR(120) NOT NULL,
    "mime" VARCHAR(40) NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "bytes" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attachedAt" TIMESTAMP(3),

    CONSTRAINT "StoredFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Route" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "description" VARCHAR(255),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Route_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RouteStop" (
    "id" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "clientId" UUID NOT NULL,

    CONSTRAINT "RouteStop_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PjpRequest" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "fromDate" DATE NOT NULL,
    "toDate" DATE NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'pending',
    "notes" VARCHAR(500),
    "submittedById" UUID,
    "decidedById" UUID,
    "decidedAt" TIMESTAMP(3),
    "decisionRemarks" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PjpRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PjpEntry" (
    "id" UUID NOT NULL,
    "pjpId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "routeId" UUID NOT NULL,

    CONSTRAINT "PjpEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Announcement" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "title" VARCHAR(100) NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Announcement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnnouncementDismissal" (
    "announcementId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "dismissedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnnouncementDismissal_pkey" PRIMARY KEY ("announcementId","userId")
);

-- CreateIndex
CREATE INDEX "StoredFile_companyId_entityType_entityId_idx" ON "StoredFile"("companyId", "entityType", "entityId");

-- CreateIndex
CREATE INDEX "StoredFile_uploadedById_entityId_idx" ON "StoredFile"("uploadedById", "entityId");

-- CreateIndex
CREATE INDEX "StoredFile_createdAt_idx" ON "StoredFile"("createdAt");

-- CreateIndex
CREATE INDEX "Route_companyId_idx" ON "Route"("companyId");

-- CreateIndex
CREATE INDEX "RouteStop_clientId_idx" ON "RouteStop"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX "RouteStop_routeId_position_key" ON "RouteStop"("routeId", "position");

-- CreateIndex
CREATE INDEX "PjpRequest_companyId_status_fromDate_idx" ON "PjpRequest"("companyId", "status", "fromDate");

-- CreateIndex
CREATE INDEX "PjpRequest_employeeId_fromDate_idx" ON "PjpRequest"("employeeId", "fromDate");

-- CreateIndex
CREATE INDEX "PjpEntry_routeId_idx" ON "PjpEntry"("routeId");

-- CreateIndex
CREATE UNIQUE INDEX "PjpEntry_pjpId_date_key" ON "PjpEntry"("pjpId", "date");

-- CreateIndex
CREATE INDEX "Announcement_companyId_startsAt_idx" ON "Announcement"("companyId", "startsAt");

-- CreateIndex
CREATE INDEX "Task_clientId_idx" ON "Task"("clientId");

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_pjpRequestId_fkey" FOREIGN KEY ("pjpRequestId") REFERENCES "PjpRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_imageFileId_fkey" FOREIGN KEY ("imageFileId") REFERENCES "StoredFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Route" ADD CONSTRAINT "Route_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RouteStop" ADD CONSTRAINT "RouteStop_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "Route"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RouteStop" ADD CONSTRAINT "RouteStop_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PjpRequest" ADD CONSTRAINT "PjpRequest_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PjpRequest" ADD CONSTRAINT "PjpRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PjpEntry" ADD CONSTRAINT "PjpEntry_pjpId_fkey" FOREIGN KEY ("pjpId") REFERENCES "PjpRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PjpEntry" ADD CONSTRAINT "PjpEntry_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "Route"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Announcement" ADD CONSTRAINT "Announcement_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementDismissal" ADD CONSTRAINT "AnnouncementDismissal_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "Announcement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written constraints
ALTER TABLE "TeamAttendanceSettings" ADD CONSTRAINT "TeamAttendanceSettings_halfDayLate_check" CHECK ("halfDayIfLateByMinutes" IS NULL OR "halfDayIfLateByMinutes" BETWEEN 1 AND 600);
ALTER TABLE "TeamAttendanceSettings" ADD CONSTRAINT "TeamAttendanceSettings_autoAfterShift_check" CHECK ("autoPunchOutAfterShiftMinutes" IS NULL OR "autoPunchOutAfterShiftMinutes" BETWEEN 0 AND 720);
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_purpose_check" CHECK ("purpose" IN ('leave_attachment', 'product_image', 'task_photo', 'task_file'));
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_entity_check" CHECK (("entityType" IS NULL AND "entityId" IS NULL) OR ("entityType" IN ('leave', 'product', 'task') AND "entityId" IS NOT NULL));
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_size_check" CHECK ("size" > 0 AND "size" <= 5242880 AND "size" = octet_length("bytes"));
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_mime_check" CHECK ("mime" IN ('image/png', 'image/jpeg', 'application/pdf'));
CREATE UNIQUE INDEX "Route_company_name_live_key" ON "Route" ("companyId", lower("name")) WHERE "deletedAt" IS NULL;
ALTER TABLE "RouteStop" ADD CONSTRAINT "RouteStop_position_check" CHECK ("position" >= 0 AND "position" < 100);
ALTER TABLE "PjpRequest" ADD CONSTRAINT "PjpRequest_status_check" CHECK ("status" IN ('pending', 'approved', 'rejected', 'cancelled'));
ALTER TABLE "PjpRequest" ADD CONSTRAINT "PjpRequest_dates_check" CHECK ("toDate" >= "fromDate" AND "toDate" - "fromDate" <= 30);
ALTER TABLE "Announcement" ADD CONSTRAINT "Announcement_window_check" CHECK ("endsAt" IS NULL OR "endsAt" > "startsAt");
