-- CreateEnum
CREATE TYPE "StepKind" AS ENUM ('RAPPEL', 'CONSTAT', 'RELANCE', 'RELANCE_FERME', 'MISE_EN_DEMEURE');

-- CreateEnum
CREATE TYPE "MessageStatus" AS ENUM ('PLANIFIE', 'A_VALIDER', 'APPROUVE', 'REPORTE', 'ENVOI_EN_COURS', 'ENVOYE', 'ANNULE', 'ECHEC');

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "remindersPaused" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "remindersResumedPaid" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "approvalThresholdCents" INTEGER NOT NULL DEFAULT 500000,
ADD COLUMN     "bic" TEXT,
ADD COLUMN     "iban" TEXT,
ADD COLUMN     "replyToEmail" TEXT,
ADD COLUMN     "signature" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "Scenario" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "activatedAt" TIMESTAMP(3),

    CONSTRAINT "Scenario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScenarioStep" (
    "id" TEXT NOT NULL,
    "scenarioId" TEXT NOT NULL,
    "kind" "StepKind" NOT NULL,
    "offsetDays" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "subjectTemplate" TEXT NOT NULL,
    "bodyTemplate" TEXT NOT NULL,

    CONSTRAINT "ScenarioStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "stepId" TEXT NOT NULL,
    "kind" "StepKind" NOT NULL,
    "status" "MessageStatus" NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "html" TEXT NOT NULL DEFAULT '',
    "aiUsed" BOOLEAN NOT NULL,
    "requiresApproval" BOOLEAN NOT NULL,
    "plannedFor" TEXT NOT NULL,
    "noticeDate" TEXT,
    "approvalRequestedAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "decidedBy" TEXT,
    "sentAt" TIMESTAMP(3),
    "providerId" TEXT,
    "cancelReason" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Scenario_organisationId_key" ON "Scenario"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "ScenarioStep_scenarioId_kind_key" ON "ScenarioStep"("scenarioId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "Message_invoiceId_stepId_key" ON "Message"("invoiceId", "stepId");

-- AddForeignKey
ALTER TABLE "Scenario" ADD CONSTRAINT "Scenario_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScenarioStep" ADD CONSTRAINT "ScenarioStep_scenarioId_fkey" FOREIGN KEY ("scenarioId") REFERENCES "Scenario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_stepId_fkey" FOREIGN KEY ("stepId") REFERENCES "ScenarioStep"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
