-- CreateEnum
CREATE TYPE "MemberRole" AS ENUM ('DIRIGEANT', 'COLLABORATEUR', 'COMPTABLE');

-- CreateEnum
CREATE TYPE "BankTransactionStatus" AS ENUM ('RATTACHE', 'A_CONFIRMER', 'IGNORE');

-- CreateEnum
CREATE TYPE "SmsStatus" AS ENUM ('ENVOI_EN_COURS', 'ENVOYE', 'ECHEC');

-- CreateEnum
CREATE TYPE "LetterStatus" AS ENUM ('ENVOI_EN_COURS', 'TRANSMIS', 'DEPOSE', 'DISTRIBUE', 'RETOURNE', 'ECHEC');

-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "letterKeyEnc" TEXT,
ADD COLUMN     "smsEnabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "city" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "postalCode" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "street" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "externalPaid" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "externalRef" TEXT;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "bankTransactionId" TEXT,
ADD COLUMN     "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Les paiements déjà notés ne datent pas d'aujourd'hui : sinon un vrai virement du même montant passerait pour l'un d'eux.
UPDATE "Payment" SET "recordedAt" = "date"::timestamp;

-- CreateTable
CREATE TABLE "Membership" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "MemberRole" NOT NULL DEFAULT 'DIRIGEANT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invitation" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "MemberRole" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3),

    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoicingLink" (
    "organisationId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'PENNYLANE',
    "tokenEnc" TEXT NOT NULL,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "syncedAt" TIMESTAMP(3),
    "alertedOn" TEXT,
    "error" TEXT,

    CONSTRAINT "InvoicingLink_pkey" PRIMARY KEY ("organisationId")
);

-- CreateTable
CREATE TABLE "BankLink" (
    "organisationId" TEXT NOT NULL,
    "providerUserId" TEXT NOT NULL,
    "connectedAt" TIMESTAMP(3),
    "syncedAt" TIMESTAMP(3),
    "alertedOn" TEXT,
    "reconnectItem" TEXT,
    "error" TEXT,

    CONSTRAINT "BankLink_pkey" PRIMARY KEY ("organisationId")
);

-- CreateTable
CREATE TABLE "BankTransaction" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "status" "BankTransactionStatus" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedBy" TEXT,

    CONSTRAINT "BankTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsMessage" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "status" "SmsStatus" NOT NULL DEFAULT 'ENVOI_EN_COURS',
    "providerId" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "SmsMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Letter" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "status" "LetterStatus" NOT NULL DEFAULT 'ENVOI_EN_COURS',
    "test" BOOLEAN NOT NULL DEFAULT false,
    "recipient" TEXT NOT NULL,
    "pdfPath" TEXT NOT NULL,
    "claimed" INTEGER NOT NULL,
    "providerId" TEXT,
    "trackingNumber" TEXT,
    "filingProof" BOOLEAN NOT NULL DEFAULT false,
    "receiptProof" BOOLEAN NOT NULL DEFAULT false,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3),

    CONSTRAINT "Letter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_candidats" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_candidats_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE INDEX "Membership_userId_idx" ON "Membership"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Membership_organisationId_userId_key" ON "Membership"("organisationId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "Invitation_tokenHash_key" ON "Invitation"("tokenHash");

-- CreateIndex
CREATE INDEX "Invitation_organisationId_idx" ON "Invitation"("organisationId");

-- CreateIndex
CREATE INDEX "BankTransaction_organisationId_status_idx" ON "BankTransaction"("organisationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "BankTransaction_organisationId_externalId_key" ON "BankTransaction"("organisationId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "SmsMessage_messageId_key" ON "SmsMessage"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX "SmsMessage_code_key" ON "SmsMessage"("code");

-- CreateIndex
CREATE INDEX "SmsMessage_organisationId_createdAt_idx" ON "SmsMessage"("organisationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Letter_providerId_key" ON "Letter"("providerId");

-- CreateIndex
CREATE INDEX "Letter_invoiceId_idx" ON "Letter"("invoiceId");

-- CreateIndex
CREATE INDEX "_candidats_B_index" ON "_candidats"("B");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_organisationId_externalRef_key" ON "Invoice"("organisationId", "externalRef");

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_bankTransactionId_fkey" FOREIGN KEY ("bankTransactionId") REFERENCES "BankTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoicingLink" ADD CONSTRAINT "InvoicingLink_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankLink" ADD CONSTRAINT "BankLink_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankTransaction" ADD CONSTRAINT "BankTransaction_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsMessage" ADD CONSTRAINT "SmsMessage_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsMessage" ADD CONSTRAINT "SmsMessage_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsMessage" ADD CONSTRAINT "SmsMessage_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Letter" ADD CONSTRAINT "Letter_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Letter" ADD CONSTRAINT "Letter_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_candidats" ADD CONSTRAINT "_candidats_A_fkey" FOREIGN KEY ("A") REFERENCES "BankTransaction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_candidats" ADD CONSTRAINT "_candidats_B_fkey" FOREIGN KEY ("B") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Reprise : jusqu'ici, chaque entreprise n'avait que des utilisateurs disposant de tous les droits.
INSERT INTO "Membership" ("id", "organisationId", "userId", "role", "createdAt")
SELECT 'm_' || "id", "organisationId", "id", 'DIRIGEANT', "createdAt" FROM "User" WHERE "organisationId" IS NOT NULL;
