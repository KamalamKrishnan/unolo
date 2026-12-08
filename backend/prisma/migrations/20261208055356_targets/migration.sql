-- CreateTable
CREATE TABLE "Target" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(500),
    "metric" VARCHAR(20) NOT NULL,
    "assigneeType" VARCHAR(10) NOT NULL,
    "employeeId" UUID,
    "teamId" UUID,
    "periodType" VARCHAR(10) NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "targetValue" DECIMAL(14,2) NOT NULL,
    "createdById" UUID,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Target_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Target_companyId_startDate_endDate_idx" ON "Target"("companyId", "startDate", "endDate");

-- CreateIndex
CREATE INDEX "Target_employeeId_idx" ON "Target"("employeeId");

-- CreateIndex
CREATE INDEX "Target_teamId_idx" ON "Target"("teamId");

-- AddForeignKey
ALTER TABLE "Target" ADD CONSTRAINT "Target_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Target" ADD CONSTRAINT "Target_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Target" ADD CONSTRAINT "Target_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Guards (hand-written)
ALTER TABLE "Target" ADD CONSTRAINT "Target_metric_check"
  CHECK ("metric" IN ('order_value', 'order_count', 'collections', 'tasks_completed'));
ALTER TABLE "Target" ADD CONSTRAINT "Target_period_check"
  CHECK ("periodType" IN ('month', 'quarter', 'custom') AND "endDate" >= "startDate" AND "endDate" - "startDate" < 366);
ALTER TABLE "Target" ADD CONSTRAINT "Target_assignee_check"
  CHECK (("assigneeType" = 'employee' AND "employeeId" IS NOT NULL AND "teamId" IS NULL)
      OR ("assigneeType" = 'team' AND "teamId" IS NOT NULL AND "employeeId" IS NULL));
ALTER TABLE "Target" ADD CONSTRAINT "Target_value_check"
  CHECK ("targetValue" > 0 AND ("metric" IN ('order_value', 'collections') OR "targetValue" = trunc("targetValue")));
ALTER TABLE "Target" ADD CONSTRAINT "Target_name_check" CHECK (length(trim("name")) >= 2);
