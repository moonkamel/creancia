import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { mailsTo } from './helpers';
import { loginAsNewCompany } from './session';

const SIREN = '380129866';
const CLIENT = 'compta@horizon-e2e.fr';
const BAILIFF = 'maitre.test@etude-exemple.test';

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

test('dossier pour le commissaire de justice : préparation, envoi, lien du commissaire et suivi', async ({ page, context, baseURL, request, browser }) => {
  await loginAsNewCompany(context, baseURL as string, { siren: SIREN, iban: 'FR7630006000011234567890189' });

  await page.goto('/import');
  await page.getByLabel('Fichier Excel ou CSV').setInputFiles('tests/fixtures/factures-procedure.csv');
  await page.getByRole('button', { name: 'Importer' }).click();
  await expect(page.getByRole('status')).toContainText('1 facture ajoutée');
  await page.goto('/');
  await page.getByRole('link', { name: /F-4001/ }).first().click();
  await page.getByRole('button', { name: 'Oui', exact: true }).click();
  await expect(page.getByText('Votre client est-il commerçant ?')).toHaveCount(0);
  await page.goto('/relances');
  const activation = page.getByTestId('activation');
  await activation.getByLabel("J'ai relu ces modèles", { exact: false }).check();
  await activation.getByRole('button', { name: 'Activer les relances automatiques' }).click();
  await expect(activation.getByRole('button', { name: /Désactiver/ })).toBeVisible();
  await page.goto('/reglages');
  await page.getByLabel('Votre commissaire de justice').selectOption('bailiff_e2e');
  await page.getByRole('button', { name: 'Enregistrer' }).last().click();
  await expect(page).toHaveURL(/commissaire=ok/);

  // 1. Une relance part ; sa remise, signalée par Brevo, devient la preuve de réception.
  tick('2026-11-15');
  tick('2026-11-16');
  expect(mailsTo(CLIENT).length).toBeGreaterThan(0);
  const [msg] = await sql<{ providerId: string }>(
    `SELECT m."providerId" FROM "Message" m JOIN "Invoice" i ON i.id = m."invoiceId" WHERE i.number = 'F-4001' AND m.status = 'ENVOYE'`,
  );
  const webhook = await request.post('/api/brevo/webhook', {
    headers: { authorization: `Bearer ${process.env.BREVO_WEBHOOK_TOKEN}` },
    data: { event: 'delivered', 'message-id': msg.providerId, email: CLIENT, ts_event: Math.floor(Date.parse('2026-11-16T09:00:00Z') / 1000) },
  });
  expect(webhook.status()).toBe(200);

  await page.goto('/');
  await page.getByRole('link', { name: /F-4001/ }).first().click();
  await expect(page.getByTestId('routing-reason')).toContainText('sans procès');
  const invoiceUrl = page.url();

  // 2. La facture elle-même rejoint les pièces.
  await page.getByText('Ajouter une pièce au dossier').click();
  await page.getByLabel('Type de pièce').selectOption('FACTURE');
  await page.getByLabel('Fichier de la pièce').setInputFiles('tests/fixtures/facture-f4001.pdf');
  await page.getByRole('button', { name: 'Ajouter la pièce' }).click();
  await expect(page.getByText('facture-f4001.pdf')).toBeVisible();

  // 3. Page du dossier : relecture, téléchargement, puis envoi confirmé.
  await page.getByRole('link', { name: 'Préparer le dossier pour le commissaire de justice' }).click();
  const dossier = page.getByTestId('dossier');
  await expect(dossier.getByTestId('blocages')).toHaveCount(0);
  await expect(dossier.getByTestId('avertissements')).toContainText('Aucune mise en demeure');
  await expect(dossier).toContainText('Maître Test, Étude Exemple');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Télécharger le dossier pour le relire' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.zip$/);
  expect(readFileSync((await download.path())!).subarray(0, 2).toString()).toBe('PK');

  await page.getByLabel("J'ai relu le dossier et je confirme l'envoi").check();
  await page.getByRole('button', { name: 'Envoyer le dossier à Maître Test' }).click();
  await expect(page).toHaveURL(/dossier=envoye/);
  await expect(page.getByRole('status').filter({ hasText: 'Dossier transmis à Maître Test' })).toBeVisible();
  await expect(page.getByTestId('procedure')).toContainText('Maître Test');
  await page.goto('/');
  await expect(page.getByTestId('invoice-row').filter({ hasText: 'F-4001' })).toContainText('Chez le commissaire de justice');

  // 4. Le commissaire ouvre son lien sans session et télécharge l'archive.
  const mail = mailsTo(BAILIFF).at(-1);
  expect(mail).toBeDefined();
  const link = new URL(/https?:\/\/\S+\/k\/\S+/.exec(mail!.text)![0]).pathname;
  const anonymous = await browser.newContext({ baseURL });
  const bailiffPage = await anonymous.newPage();
  await bailiffPage.goto(link);
  await expect(bailiffPage.getByText('F-4001').first()).toBeVisible();
  const zip = await anonymous.request.post(`${link}/archive`);
  expect(zip.status()).toBe(200);
  expect(zip.headers()['content-type']).toContain('application/zip');
  await anonymous.close();

  // 5. Suivi : le titre exécutoire est obtenu.
  await page.goto(invoiceUrl);
  const block = page.getByTestId('procedure');
  await block.getByText('Ajouter une étape').click();
  await block.getByLabel('Étape').selectOption({ label: 'Ordre de payer obtenu (titre exécutoire)' });
  await block.getByLabel('Date').fill('2026-11-15');
  await block.getByRole('button', { name: "Ajouter l'étape" }).click();
  await expect(page.getByTestId('etapes')).toContainText('Ordre de payer obtenu (titre exécutoire)');

  // 6. Plus aucune relance au client pendant la procédure.
  await expect(page.getByTestId('relances')).toContainText('Dossier chez le commissaire de justice');
  const before = mailsTo(CLIENT).length;
  tick('2026-11-23');
  tick('2026-11-24');
  expect(mailsTo(CLIENT)).toHaveLength(before);
});
