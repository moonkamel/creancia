-- CreateEnum
CREATE TYPE "DraftStatus" AS ENUM ('RECUE', 'A_VERIFIER', 'CONFIRMEE', 'ECARTEE');

-- CreateEnum
CREATE TYPE "DraftSource" AS ENUM ('DEPOT', 'EMAIL');

-- CreateEnum
CREATE TYPE "InboundStatus" AS ENUM ('RECU', 'TRAITE', 'ECHEC');

-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "draftsNotifiedOn" TEXT,
ADD COLUMN     "inboundAlias" TEXT;

-- CreateTable
CREATE TABLE "InvoiceDraft" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "status" "DraftStatus" NOT NULL DEFAULT 'RECUE',
    "source" "DraftSource" NOT NULL,
    "filePath" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "senderEmail" TEXT,
    "senderKnown" BOOLEAN NOT NULL DEFAULT true,
    "suggestedClientEmail" TEXT,
    "readBy" TEXT,
    "read" JSONB,
    "readError" TEXT,
    "claimedAt" TIMESTAMP(3),
    "invoiceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedBy" TEXT,

    CONSTRAINT "InvoiceDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InboundEmail" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "sender" TEXT NOT NULL,
    "recipients" JSONB NOT NULL,
    "subject" TEXT NOT NULL,
    "attachments" JSONB NOT NULL,
    "status" "InboundStatus" NOT NULL DEFAULT 'RECU',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InboundEmail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InvoiceDraft_organisationId_status_idx" ON "InvoiceDraft"("organisationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceDraft_organisationId_sha256_key" ON "InvoiceDraft"("organisationId", "sha256");

-- CreateIndex
CREATE INDEX "InboundEmail_status_nextAttemptAt_idx" ON "InboundEmail"("status", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "InboundEmail_organisationId_messageId_key" ON "InboundEmail"("organisationId", "messageId");

-- CreateIndex
CREATE UNIQUE INDEX "Organisation_inboundAlias_key" ON "Organisation"("inboundAlias");

-- AddForeignKey
ALTER TABLE "InvoiceDraft" ADD CONSTRAINT "InvoiceDraft_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceDraft" ADD CONSTRAINT "InvoiceDraft_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InboundEmail" ADD CONSTRAINT "InboundEmail_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

