-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "templateId" UUID,
ADD COLUMN     "templateValues" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "complianceBadDaysLimit" INTEGER NOT NULL DEFAULT 3;

-- CreateTable
CREATE TABLE "TeamAttendanceSettings" (
    "teamId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "punchInsideGeofence" BOOLEAN NOT NULL DEFAULT false,
    "blockEarlyPunchOut" BOOLEAN NOT NULL DEFAULT false,
    "autoPunchOutHours" INTEGER,
    "requireLocation" BOOLEAN NOT NULL DEFAULT false,
    "updatedById" UUID,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeamAttendanceSettings_pkey" PRIMARY KEY ("teamId")
);

-- CreateTable
CREATE TABLE "TeamLocationSettings" (
    "teamId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "trackingEnabled" BOOLEAN NOT NULL DEFAULT true,
    "intervalSec" INTEGER NOT NULL DEFAULT 300,
    "onlyWhilePunchedIn" BOOLEAN NOT NULL DEFAULT true,
    "minDistanceM" INTEGER NOT NULL DEFAULT 50,
    "updatedById" UUID,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeamLocationSettings_pkey" PRIMARY KEY ("teamId")
);

-- CreateTable
CREATE TABLE "TeamOdometerSettings" (
    "teamId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "readingAtPunchIn" BOOLEAN NOT NULL DEFAULT true,
    "readingAtPunchOut" BOOLEAN NOT NULL DEFAULT true,
    "photoRequired" BOOLEAN NOT NULL DEFAULT false,
    "unit" VARCHAR(2) NOT NULL DEFAULT 'km',
    "maxDailyDistance" INTEGER NOT NULL DEFAULT 300,
    "updatedById" UUID,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeamOdometerSettings_pkey" PRIMARY KEY ("teamId")
);

-- CreateTable
CREATE TABLE "ClientTemplate" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "description" VARCHAR(255),
    "teamIds" UUID[],
    "fields" JSONB NOT NULL,
    "createdById" UUID,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ClientTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientTemplateMapping" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "sourceTemplateId" UUID NOT NULL,
    "targetTemplateId" UUID NOT NULL,
    "fieldMap" JSONB NOT NULL DEFAULT '{}',
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientTemplateMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Webhook" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "url" VARCHAR(500) NOT NULL,
    "secret" VARCHAR(80) NOT NULL,
    "events" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Webhook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntegrationLog" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "webhookId" UUID,
    "eventId" UUID NOT NULL,
    "event" VARCHAR(40) NOT NULL,
    "integration" VARCHAR(80) NOT NULL,
    "entityName" VARCHAR(40) NOT NULL,
    "entityId" UUID,
    "payload" JSONB NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "responseStatus" INTEGER,
    "error" VARCHAR(500),
    "replayed" BOOLEAN NOT NULL DEFAULT false,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAttemptAt" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IntegrationLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommunicationRule" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "recipient" VARCHAR(20) NOT NULL,
    "contact" VARCHAR(60),
    "event" VARCHAR(40) NOT NULL,
    "channel" VARCHAR(10) NOT NULL,
    "teamIds" UUID[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "CommunicationRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommunicationLog" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "ruleId" UUID,
    "event" VARCHAR(40) NOT NULL,
    "channel" VARCHAR(10) NOT NULL,
    "to" VARCHAR(80),
    "subject" VARCHAR(200) NOT NULL,
    "status" VARCHAR(10) NOT NULL,
    "detail" VARCHAR(300),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommunicationLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TeamAttendanceSettings_companyId_idx" ON "TeamAttendanceSettings"("companyId");

-- CreateIndex
CREATE INDEX "TeamLocationSettings_companyId_idx" ON "TeamLocationSettings"("companyId");

-- CreateIndex
CREATE INDEX "TeamOdometerSettings_companyId_idx" ON "TeamOdometerSettings"("companyId");

-- CreateIndex
CREATE INDEX "ClientTemplate_companyId_idx" ON "ClientTemplate"("companyId");

-- CreateIndex
CREATE INDEX "ClientTemplateMapping_companyId_idx" ON "ClientTemplateMapping"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "ClientTemplateMapping_sourceTemplateId_targetTemplateId_key" ON "ClientTemplateMapping"("sourceTemplateId", "targetTemplateId");

-- CreateIndex
CREATE INDEX "Webhook_companyId_idx" ON "Webhook"("companyId");

-- CreateIndex
CREATE INDEX "IntegrationLog_companyId_occurredAt_idx" ON "IntegrationLog"("companyId", "occurredAt");

-- CreateIndex
CREATE INDEX "IntegrationLog_status_nextAttemptAt_idx" ON "IntegrationLog"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "CommunicationRule_companyId_event_idx" ON "CommunicationRule"("companyId", "event");

-- CreateIndex
CREATE INDEX "CommunicationLog_companyId_createdAt_idx" ON "CommunicationLog"("companyId", "createdAt");

-- AddForeignKey
ALTER TABLE "Client" ADD CONSTRAINT "Client_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ClientTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamAttendanceSettings" ADD CONSTRAINT "TeamAttendanceSettings_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamLocationSettings" ADD CONSTRAINT "TeamLocationSettings_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamOdometerSettings" ADD CONSTRAINT "TeamOdometerSettings_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientTemplate" ADD CONSTRAINT "ClientTemplate_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientTemplateMapping" ADD CONSTRAINT "ClientTemplateMapping_sourceTemplateId_fkey" FOREIGN KEY ("sourceTemplateId") REFERENCES "ClientTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientTemplateMapping" ADD CONSTRAINT "ClientTemplateMapping_targetTemplateId_fkey" FOREIGN KEY ("targetTemplateId") REFERENCES "ClientTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Webhook" ADD CONSTRAINT "Webhook_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntegrationLog" ADD CONSTRAINT "IntegrationLog_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntegrationLog" ADD CONSTRAINT "IntegrationLog_webhookId_fkey" FOREIGN KEY ("webhookId") REFERENCES "Webhook"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunicationRule" ADD CONSTRAINT "CommunicationRule_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunicationLog" ADD CONSTRAINT "CommunicationLog_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Guards (hand-written)
ALTER TABLE "Company" ADD CONSTRAINT "Company_complianceBadDaysLimit_check" CHECK ("complianceBadDaysLimit" BETWEEN 1 AND 30);
ALTER TABLE "TeamAttendanceSettings" ADD CONSTRAINT "TeamAttendanceSettings_hours_check" CHECK ("autoPunchOutHours" IS NULL OR "autoPunchOutHours" BETWEEN 1 AND 24);
ALTER TABLE "TeamLocationSettings" ADD CONSTRAINT "TeamLocationSettings_values_check"
  CHECK ("intervalSec" IN (30, 60, 120, 300, 600, 900) AND "minDistanceM" BETWEEN 0 AND 500);
ALTER TABLE "TeamOdometerSettings" ADD CONSTRAINT "TeamOdometerSettings_values_check"
  CHECK ("unit" IN ('km', 'mi') AND "maxDailyDistance" BETWEEN 1 AND 2000);
ALTER TABLE "ClientTemplate" ADD CONSTRAINT "ClientTemplate_fields_check" CHECK (jsonb_typeof("fields") = 'array' AND length(trim("name")) > 0);
CREATE UNIQUE INDEX "ClientTemplate_company_name_live_key" ON "ClientTemplate" ("companyId", lower("name")) WHERE "deletedAt" IS NULL;
ALTER TABLE "ClientTemplateMapping" ADD CONSTRAINT "ClientTemplateMapping_distinct_check" CHECK ("sourceTemplateId" <> "targetTemplateId");
ALTER TABLE "Client" ADD CONSTRAINT "Client_templateValues_check" CHECK (jsonb_typeof("templateValues") = 'object');
ALTER TABLE "Webhook" ADD CONSTRAINT "Webhook_url_check" CHECK ("url" ~* '^https?://');
ALTER TABLE "IntegrationLog" ADD CONSTRAINT "IntegrationLog_status_check" CHECK ("status" IN ('pending', 'succeeded', 'failed') AND "attempts" >= 0);
ALTER TABLE "CommunicationRule" ADD CONSTRAINT "CommunicationRule_values_check"
  CHECK ("recipient" IN ('employee', 'reporting_manager', 'custom') AND "channel" IN ('email', 'sms', 'whatsapp')
     AND ("recipient" <> 'custom' OR "contact" IS NOT NULL));
ALTER TABLE "CommunicationLog" ADD CONSTRAINT "CommunicationLog_status_check" CHECK ("status" IN ('logged', 'skipped'));
