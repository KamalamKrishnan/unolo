-- AlterTable
ALTER TABLE "User" ADD COLUMN     "notificationMutes" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "UserNotification" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "category" VARCHAR(20) NOT NULL,
    "type" VARCHAR(40) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "body" VARCHAR(500) NOT NULL,
    "link" VARCHAR(300) NOT NULL,
    "entityId" UUID,
    "actorId" UUID,
    "dedupeKey" VARCHAR(200) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "UserNotification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UserNotification_userId_createdAt_idx" ON "UserNotification"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "UserNotification_userId_readAt_idx" ON "UserNotification"("userId", "readAt");

-- CreateIndex
CREATE INDEX "UserNotification_createdAt_idx" ON "UserNotification"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "UserNotification_userId_dedupeKey_key" ON "UserNotification"("userId", "dedupeKey");

-- AddForeignKey
ALTER TABLE "UserNotification" ADD CONSTRAINT "UserNotification_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserNotification" ADD CONSTRAINT "UserNotification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Guards (hand-written)
ALTER TABLE "UserNotification" ADD CONSTRAINT "UserNotification_category_check"
  CHECK ("category" IN ('leaves', 'attendance', 'expense', 'geofence', 'gps', 'orders', 'tasks'));
ALTER TABLE "UserNotification" ADD CONSTRAINT "UserNotification_text_check"
  CHECK (length("title") > 0 AND length("dedupeKey") > 0 AND "link" LIKE '/%');
ALTER TABLE "User" ADD CONSTRAINT "User_notificationMutes_check"
  CHECK ("notificationMutes" <@ ARRAY['leaves', 'attendance', 'expense', 'geofence', 'gps', 'orders', 'tasks']::TEXT[]);
