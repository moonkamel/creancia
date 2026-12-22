-- Essais de lecture d'un document : au-delà de deux, il est complété à la main.
ALTER TABLE "InvoiceDraft" ADD COLUMN "readAttempts" INTEGER NOT NULL DEFAULT 0;
-- Ce que le dirigeant doit savoir d'un e-mail non pris en entier ; vidé quand il en a pris note.
ALTER TABLE "InboundEmail" ADD COLUMN "problem" TEXT;
