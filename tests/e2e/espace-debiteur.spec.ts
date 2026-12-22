import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import pg from 'pg';
import Stripe from 'stripe';
import { mailsTo } from './helpers';
import { loginAsNewCompany } from './session';

const SIREN = '552100554';
const CLIENTS = { 'F-3001': 'compta@soleil-e2e.fr', 'F-3002': 'factures@chene-e2e.fr', 'F-3003': 'paiement@prisme-e2e.fr' } as const;

function tick(date: string): void {
  execFileSync('npx', ['tsx', 'scripts/tick.ts', date], { env: process.env, stdio: 'pipe' });
}

async function sql<T = Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    return (await client.query(query, params)).rows as T[];
  } finally {
    await client.end();
  }
}

const spaceLink = (email: string) => {
  const mail = mailsTo(email).find((m) => /\/d\/\S+/.test(m.text));
  if (!mail) throw new Error(`Aucune relance avec lien pour ${email}`);
  return new URL(/https?:\/\/\S+\/d\/\S+/.exec(mail.text)![0]).pathname;
};

test("espace débiteur : échéancier, litige, paiement Stripe et arrêt des relances", async ({ page, context, baseURL, request }) => {
  const boss = await loginAsNewCompany(context, baseURL as string, { siren: SIREN, iban: 'FR7630006000011234567890189' });

  await page.goto('/import');
  await page.getByLabel('Fichier Excel ou CSV').setInputFiles('tests/fixtures/factures-debiteur.csv');
  await page.getByRole('button', { name: 'Importer' }).click();
  await expect(page.getByRole('status')).toContainText('3 factures ajoutées');
  await page.goto('/relances');
  const activation = page.getByTestId('activation');
  await activation.getByLabel("J'ai relu ces modèles", { exact: false }).check();
  await activation.getByRole('button', { name: 'Activer les relances automatiques' }).click();
  await expect(activation.getByRole('button', { name: /Désactiver/ })).toBeVisible();

  // 1. Préavis puis envoi : chaque client reçoit une relance avec le lien de son espace.
  tick('2026-11-15');
  tick('2026-11-16');
  for (const email of Object.values(CLIENTS)) expect(mailsTo(email).some((m) => m.text.includes('/d/'))).toBe(true);

  // 2. F-3001 : le client propose 3 mensualités, acceptées automatiquement.
  await page.goto(spaceLink(CLIENTS['F-3001']));
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Boulangerie Soleil doit');
  await expect(page.getByText('FR76 3000 6000 0112 3456 7890 189')).toBeVisible();
  await page.getByText('Proposer un échéancier').click();
  await page.getByLabel('Nombre de mensualités').selectOption('3');
  await page.getByLabel('Date de la première mensualité').fill('2026-11-20');
  await page.getByRole('button', { name: 'Proposer cet échéancier' }).click();
  await expect(page.getByRole('status')).toContainText('Échéancier accepté');
  await page.getByRole('link', { name: 'Voir la page à jour' }).click();
  await expect(page.getByText('Votre échéancier')).toBeVisible();

  await page.goto('/');
  await page.getByRole('link', { name: /F-3001/ }).first().click();
  await expect(page.getByTestId('echeancier')).toContainText('Accepté');
  await expect(page.getByTestId('relances')).toContainText('Échéancier accepté : relances arrêtées');

  // 3. F-3002 : le client signale « Déjà payé » ; le dirigeant est prévenu, puis clôt le litige.
  await page.goto(spaceLink(CLIENTS['F-3002']));
  await page.getByText('Signaler un problème sur cette facture').click();
  await page.getByLabel('Motif').selectOption({ label: 'Déjà payé' });
  await page.getByLabel(/Commentaire/).fill('Réglé par virement le 8 novembre.');
  await page.getByRole('button', { name: 'Signaler le problème' }).click();
  await expect(page.getByRole('status')).toContainText('Merci');
  const alert = mailsTo(boss).find((m) => m.subject.includes('Problème signalé'));
  expect(alert?.text).toContain('Déjà payé');
  expect(alert?.text).toContain('Réglé par virement le 8 novembre.');

  await page.goto('/');
  await expect(page.getByTestId('a-traiter')).toContainText('F-3002');
  await page.getByRole('link', { name: /F-3002/ }).first().click();
  await expect(page.getByTestId('litige')).toContainText('Déjà payé');
  await page.getByRole('button', { name: 'Litige résolu : reprendre les relances' }).click();
  await expect(page.getByTestId('litige')).toHaveCount(0);

  // 4. F-3003 : paiement Stripe reçu par webhook, rejoué sans effet.
  const [org] = await sql<{ id: string }>('SELECT id FROM "Organisation" WHERE siren = $1', [SIREN]);
  await sql('UPDATE "Organisation" SET "stripeAccountId" = $1 WHERE id = $2', ['acct_e2e', org.id]);
  const [inv] = await sql<{ id: string }>('SELECT id FROM "Invoice" WHERE "organisationId" = $1 AND number = $2', [org.id, 'F-3003']);
  const payload = JSON.stringify({
    id: 'evt_e2e_1', object: 'event', type: 'checkout.session.completed', account: 'acct_e2e', api_version: '2026-12-16.endive',
    created: Math.floor(Date.parse('2026-11-16T10:00:00Z') / 1000), livemode: false, pending_webhooks: 0, request: null,
    data: { object: { id: 'cs_e2e_1', object: 'checkout.session', amount_total: 60000, currency: 'eur', created: 1_794_000_000, status: 'complete', payment_status: 'paid', metadata: { invoiceId: inv.id, installmentId: '' } } },
  });
  const signature = new Stripe('sk_test_verification_seulement').webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET! });
  for (let i = 0; i < 2; i++) {
    const res = await request.post('/api/stripe/webhook', { data: payload, headers: { 'stripe-signature': signature, 'content-type': 'application/json' } });
    expect(res.status()).toBe(200);
  }
  expect(await sql('SELECT id FROM "Payment" WHERE "invoiceId" = $1', [inv.id])).toHaveLength(1);
  await page.goto('/');
  await page.getByRole('link', { name: /F-3003/ }).first().click();
  await expect(page.getByTestId('stage')).toHaveText('Soldée');

  // 5. Plus aucune relance pour F-3001 (échéancier) ni F-3003 (payée).
  const before = { soleil: mailsTo(CLIENTS['F-3001']).length, prisme: mailsTo(CLIENTS['F-3003']).length };
  tick('2026-11-23');
  tick('2026-11-24');
  expect(mailsTo(CLIENTS['F-3001'])).toHaveLength(before.soleil);
  expect(mailsTo(CLIENTS['F-3003'])).toHaveLength(before.prisme);
});
