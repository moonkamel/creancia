import { rmSync } from 'node:fs';
import { config } from 'dotenv';
import pg from 'pg';

/** Vide la base de test et les e-mails capturés avant la série de tests de bout en bout. */
export default async function globalSetup() {
  config({ path: '.env.test', override: true });
  const url = process.env.DATABASE_URL ?? '';
  if (!url.includes('creancia_test')) throw new Error('Les tests e2e doivent tourner sur creancia_test');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query(
    'TRUNCATE "Letter","SmsMessage","BankTransaction","BankLink","InvoicingLink","Invitation","Membership","InvoiceDraft","InboundEmail","SepaHold","ProcedureEvent","Procedure","Installment","PaymentPlan","Dispute","Message","ScenarioStep","Scenario","AuditEvent","ProofPiece","Payment","Invoice","Client","Session","Account","VerificationToken","User","Organisation","ReferenceRate" CASCADE',
  );
  // Commissaire fictif proposé dans les réglages (la table n'est jamais vidée : elle est gérée par Créancia).
  await client.query(
    `INSERT INTO "Bailiff"(id,name,office,email,active) VALUES ('bailiff_e2e','Maître Test','Étude Exemple','maitre.test@etude-exemple.test',true)
     ON CONFLICT (email) DO UPDATE SET active = true`,
  );
  await client.end();
  rmSync(process.env.UPLOAD_DIR ?? './uploads/test', { recursive: true, force: true });
}
