import { expect, test } from '@playwright/test';
import pg from 'pg';
import { magicLink, mailsTo } from './helpers';
import { loginAsNewCompany } from './session';

const SIREN = '404833048';

async function sql<T = Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    return (await client.query(query, params)).rows as T[];
  } finally {
    await client.end();
  }
}

test('comptable invité, virement à confirmer, coordonnées du client et lettre recommandée', async ({ page, context, baseURL, browser }) => {
  await loginAsNewCompany(context, baseURL as string, { siren: SIREN, iban: 'FR7630006000011234567890189' });
  await page.goto('/import');
  await page.getByLabel('Fichier Excel ou CSV').setInputFiles('tests/fixtures/factures-procedure.csv');
  await page.getByRole('button', { name: 'Importer' }).click();
  await expect(page.getByRole('status')).toContainText('1 facture ajoutée');
  const [invoice] = await sql<{ id: string; organisationId: string }>(`SELECT i.id, i."organisationId" FROM "Invoice" i JOIN "Organisation" o ON o.id = i."organisationId" WHERE o.siren = $1`, [SIREN]);

  // 1. Le dirigeant invite sa comptable, qui se connecte par le lien et consulte sans rien pouvoir changer.
  const guest = `comptable-${Date.now()}@cabinet-e2e.fr`;
  await page.goto('/reglages');
  await page.getByText('Inviter un collègue ou votre comptable').click();
  await page.getByLabel('E-mail de la personne à inviter').fill(guest);
  await page.getByRole('radio', { name: /Comptable/ }).check();
  await page.getByRole('button', { name: "Envoyer l'invitation" }).click();
  await expect(page.getByTestId('membres')).toContainText(guest);

  const other = await browser.newContext({ baseURL });
  const accountant = await other.newPage();
  await accountant.goto(new URL(/https?:\/\/\S+\/invitation\/\S+/.exec(mailsTo(guest).at(-1)!.text)![0]).pathname);
  await accountant.getByRole('button', { name: 'Recevoir mon lien de connexion' }).click();
  await expect.poll(() => mailsTo(guest).length).toBe(2);
  await accountant.goto(magicLink(mailsTo(guest).at(-1)!.text));
  await accountant.getByRole('button', { name: "Accepter l'invitation" }).click();
  await expect(accountant.getByText('Parcours SAS')).toBeVisible();
  await expect(accountant.getByRole('navigation').getByText('Réglages')).toHaveCount(0);
  await accountant.goto(`/factures/${invoice.id}`);
  await expect(accountant.getByRole('heading', { name: 'Relances' })).toBeVisible();
  await expect(accountant.locator('main').getByRole('button')).toHaveCount(0);
  await expect(accountant.locator('main')).not.toContainText(/\/d\/[\w-]{20}/);
  await accountant.goto('/reglages');
  await expect(accountant.getByRole('alert').filter({ hasText: 'demandez au dirigeant' })).toBeVisible();
  await other.close();

  // 2. Un virement douteux attend une réponse : il solde la facture choisie.
  const [{ due }] = await sql<{ due: number }>(`SELECT "amountTtc" AS due FROM "Invoice" WHERE id = $1`, [invoice.id]);
  await sql(
    `INSERT INTO "BankTransaction"(id,"organisationId","externalId",date,label,amount,status) VALUES ('tx_e2e',$1,'e2e','2026-11-14','VIR SEPA HORIZON',$2,'A_CONFIRMER')`,
    [invoice.organisationId, due],
  );
  await sql(`INSERT INTO "_candidats"("A","B") VALUES ('tx_e2e',$1)`, [invoice.id]);
  // Une seconde facture, encore due, pour la suite.
  await sql(
    `INSERT INTO "Invoice"(id,"organisationId","clientId",number,"issueDate","dueDate","amountTtc") SELECT 'inv_e2e_2',"organisationId","clientId",'F-4002',"issueDate","dueDate",150000 FROM "Invoice" WHERE id = $1`,
    [invoice.id],
  );
  await page.goto('/');
  await page.getByTestId('virements').getByRole('link').click();
  await expect(page.getByTestId('virement')).toContainText('VIR SEPA HORIZON');
  await page.getByRole('button', { name: "C'est cette facture" }).click();
  await expect(page.getByRole('status')).toContainText('Paiement enregistré');
  await page.goto(`/factures/${invoice.id}`);
  await expect(page.getByTestId('stage')).toContainText('Soldée');
  await expect(page.getByTestId('paiements')).toContainText('virement reçu');
  await page.getByRole('button', { name: 'Ce virement ne concerne pas cette facture' }).click();
  await expect(page.getByTestId('paiements')).toHaveCount(0);

  // 3. Mise en demeure en recommandé : adresses demandées, puis lettre à télécharger sans clé MySendingBox.
  await page.goto('/factures/inv_e2e_2');
  await page.getByRole('link', { name: 'Envoyer une mise en demeure en recommandé' }).click();
  await page.getByLabel('Adresse de votre entreprise').fill('12 rue des Lilas, 35000 Rennes');
  await page.getByRole('button', { name: "Enregistrer l'adresse" }).click();
  await page.getByLabel('Rue, pour un recommandé (facultatif)').fill('1 rue du Port');
  // Une erreur ne fait pas perdre la saisie.
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Adresse incomplète' })).toBeVisible();
  await expect(page.getByLabel('Rue, pour un recommandé (facultatif)')).toHaveValue('1 rue du Port');
  await page.getByLabel('Code postal').fill('35400');
  await page.getByLabel('Ville').fill('Saint-Malo');
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByTestId('lettre')).toContainText('vaut mise en demeure de payer');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Télécharger la lettre (PDF)' }).click()]);
  expect(download.suggestedFilename()).toBe('mise-en-demeure.pdf');
});

test('onglet resté ouvert sur une autre entreprise : les réglages ne sont pas modifiés', async ({ page, context, baseURL }) => {
  await loginAsNewCompany(context, baseURL as string, { siren: '552081317', iban: 'FR7630006000011234567890189' });
  await page.goto('/reglages');
  await sql(`INSERT INTO "Organisation"(id,siren,name) VALUES ('org_e2e_autre','542051180','Deuxième SARL')`);
  await sql(
    `INSERT INTO "Membership"(id,"organisationId","userId",role) SELECT 'mem_e2e_autre','org_e2e_autre',m."userId",'DIRIGEANT' FROM "Membership" m JOIN "Organisation" o ON o.id = m."organisationId" WHERE o.siren = '552081317'`,
  );
  const second = await context.newPage();
  await second.goto('/');
  await second.getByText("Changer d'entreprise").click();
  await second.getByRole('button', { name: 'Deuxième SARL' }).click();
  await expect(second.getByText('Deuxième SARL').first()).toBeVisible();
  await page.getByRole('button', { name: 'Enregistrer' }).first().click();
  await expect(page.getByRole('alert').filter({ hasText: "rien n'a été modifié" })).toBeVisible();
  expect(await sql(`SELECT iban FROM "Organisation" WHERE id = 'org_e2e_autre'`)).toEqual([{ iban: null }]);
});
