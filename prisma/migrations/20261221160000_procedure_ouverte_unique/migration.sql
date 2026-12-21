-- CreateIndex
CREATE UNIQUE INDEX "Procedure_invoiceId_open_key" ON "Procedure"("invoiceId") WHERE (status NOT IN ('REGLEE', 'ABANDONNEE'));

