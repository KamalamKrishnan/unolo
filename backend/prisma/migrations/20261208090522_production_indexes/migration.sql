-- CreateIndex
CREATE INDEX "Client_templateId_idx" ON "Client"("templateId");

-- CreateIndex
CREATE INDEX "ClientTemplateMapping_targetTemplateId_idx" ON "ClientTemplateMapping"("targetTemplateId");

-- CreateIndex
CREATE INDEX "CompOffRequest_leaveTypeId_idx" ON "CompOffRequest"("leaveTypeId");

-- CreateIndex
CREATE INDEX "Employee_holidayPlanId_idx" ON "Employee"("holidayPlanId");

-- CreateIndex
CREATE INDEX "Employee_leavePolicyId_idx" ON "Employee"("leavePolicyId");

-- CreateIndex
CREATE INDEX "ExpenseClaim_teamId_idx" ON "ExpenseClaim"("teamId");

-- CreateIndex
CREATE INDEX "IntegrationLog_webhookId_idx" ON "IntegrationLog"("webhookId");

-- CreateIndex
CREATE INDEX "LeaveAdjustment_leaveTypeId_idx" ON "LeaveAdjustment"("leaveTypeId");

-- CreateIndex
CREATE INDEX "LeaveRequest_leaveTypeId_idx" ON "LeaveRequest"("leaveTypeId");

-- CreateIndex
CREATE INDEX "Order_teamId_idx" ON "Order"("teamId");

-- CreateIndex
CREATE INDEX "Product_imageFileId_idx" ON "Product"("imageFileId");

-- CreateIndex
CREATE INDEX "ReportSchedule_customReportId_idx" ON "ReportSchedule"("customReportId");

-- CreateIndex
CREATE INDEX "ReportSchedule_ownerId_idx" ON "ReportSchedule"("ownerId");

-- CreateIndex
CREATE INDEX "RosterEntry_shiftId_idx" ON "RosterEntry"("shiftId");

-- CreateIndex
CREATE INDEX "Task_pjpRequestId_idx" ON "Task"("pjpRequestId");

-- CreateIndex
CREATE INDEX "User_designationId_idx" ON "User"("designationId");
