-- CreateTable
CREATE TABLE "SepaHold" (
    "sessionId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SepaHold_pkey" PRIMARY KEY ("sessionId")
);

-- CreateIndex
CREATE INDEX "SepaHold_invoiceId_idx" ON "SepaHold"("invoiceId");

-- AddForeignKey
ALTER TABLE "SepaHold" ADD CONSTRAINT "SepaHold_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

