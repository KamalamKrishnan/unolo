-- AlterTable
ALTER TABLE "ExpenseCategory" ADD COLUMN     "ratePerKm" DECIMAL(10,2);

-- CreateTable
CREATE TABLE "ExpenseClaim" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "teamId" UUID,
    "categoryId" UUID NOT NULL,
    "expenseDate" DATE NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "distanceKm" DECIMAL(10,2),
    "ratePerKm" DECIMAL(10,2),
    "claimed" DECIMAL(12,2) NOT NULL,
    "lastApproved" DECIMAL(12,2),
    "approved" DECIMAL(12,2),
    "status" VARCHAR(10) NOT NULL DEFAULT 'pending',
    "pendingWithId" UUID,
    "comment" VARCHAR(500),
    "version" INTEGER NOT NULL DEFAULT 0,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leftPendingAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "paidOn" DATE,
    "paidReference" VARCHAR(100),
    "paidById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExpenseClaim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpenseAttachment" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "claimId" UUID,
    "name" VARCHAR(120) NOT NULL,
    "mime" VARCHAR(40) NOT NULL,
    "size" INTEGER NOT NULL,
    "bytes" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpenseAction" (
    "id" UUID NOT NULL,
    "claimId" UUID NOT NULL,
    "action" VARCHAR(10) NOT NULL,
    "actorId" UUID,
    "amount" DECIMAL(12,2),
    "comment" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpenseSettings" (
    "companyId" UUID NOT NULL,
    "managerApproval" BOOLEAN NOT NULL DEFAULT true,
    "pendingOverdueDays" INTEGER NOT NULL DEFAULT 7,
    "approvedOverdueDays" INTEGER NOT NULL DEFAULT 15,
    "submissionWindowDays" INTEGER NOT NULL DEFAULT 30,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExpenseSettings_pkey" PRIMARY KEY ("companyId")
);

-- CreateIndex
CREATE INDEX "ExpenseClaim_companyId_expenseDate_idx" ON "ExpenseClaim"("companyId", "expenseDate");

-- CreateIndex
CREATE INDEX "ExpenseClaim_employeeId_categoryId_expenseDate_idx" ON "ExpenseClaim"("employeeId", "categoryId", "expenseDate");

-- CreateIndex
CREATE INDEX "ExpenseClaim_companyId_status_idx" ON "ExpenseClaim"("companyId", "status");

-- CreateIndex
CREATE INDEX "ExpenseClaim_pendingWithId_idx" ON "ExpenseClaim"("pendingWithId");

-- CreateIndex
CREATE INDEX "ExpenseClaim_categoryId_idx" ON "ExpenseClaim"("categoryId");

-- CreateIndex
CREATE INDEX "ExpenseAttachment_claimId_idx" ON "ExpenseAttachment"("claimId");

-- CreateIndex
CREATE INDEX "ExpenseAttachment_employeeId_claimId_idx" ON "ExpenseAttachment"("employeeId", "claimId");

-- CreateIndex
CREATE INDEX "ExpenseAttachment_companyId_createdAt_idx" ON "ExpenseAttachment"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "ExpenseAction_claimId_createdAt_idx" ON "ExpenseAction"("claimId", "createdAt");

-- AddForeignKey
ALTER TABLE "ExpenseClaim" ADD CONSTRAINT "ExpenseClaim_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseClaim" ADD CONSTRAINT "ExpenseClaim_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseClaim" ADD CONSTRAINT "ExpenseClaim_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseClaim" ADD CONSTRAINT "ExpenseClaim_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ExpenseCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseClaim" ADD CONSTRAINT "ExpenseClaim_pendingWithId_fkey" FOREIGN KEY ("pendingWithId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseAttachment" ADD CONSTRAINT "ExpenseAttachment_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "ExpenseClaim"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseAction" ADD CONSTRAINT "ExpenseAction_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "ExpenseClaim"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseSettings" ADD CONSTRAINT "ExpenseSettings_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Guards against invalid data from any writer.
ALTER TABLE "ExpenseCategory" ADD CONSTRAINT "ExpenseCategory_rate_check" CHECK ("ratePerKm" IS NULL OR "ratePerKm" > 0);
ALTER TABLE "ExpenseClaim" ADD CONSTRAINT "ExpenseClaim_status_check" CHECK ("status" IN ('pending', 'approved', 'rejected', 'paid', 'withdrawn'));
ALTER TABLE "ExpenseClaim" ADD CONSTRAINT "ExpenseClaim_amounts_check" CHECK (
  "claimed" > 0
  AND ("lastApproved" IS NULL OR ("lastApproved" > 0 AND "lastApproved" <= "claimed"))
  AND ("approved" IS NULL OR ("approved" > 0 AND "approved" <= "claimed"))
  AND ("distanceKm" IS NULL OR "distanceKm" > 0)
  AND ("status" NOT IN ('approved', 'paid') OR "approved" IS NOT NULL)
);
ALTER TABLE "ExpenseAttachment" ADD CONSTRAINT "ExpenseAttachment_file_check" CHECK ("size" > 0 AND "size" <= 716800 AND "mime" IN ('image/png', 'image/jpeg', 'application/pdf'));
ALTER TABLE "ExpenseAction" ADD CONSTRAINT "ExpenseAction_action_check" CHECK ("action" IN ('submit', 'edit', 'approve', 'reject', 'pay', 'withdraw'));
ALTER TABLE "ExpenseSettings" ADD CONSTRAINT "ExpenseSettings_days_check" CHECK ("pendingOverdueDays" BETWEEN 1 AND 90 AND "approvedOverdueDays" BETWEEN 1 AND 90 AND "submissionWindowDays" BETWEEN 1 AND 365);
