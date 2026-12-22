import { expect, test, type Page } from '@playwright/test';
import { loginAsNewCompany } from './session';

const SIREN = '542051180';

async function fitsPhone(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test('import sans effort : Excel, PDF, vérification et adresse de réception', async ({ page, context, baseURL, request }) => {
  await loginAsNewCompany(context, baseURL as string, { siren: SIREN });
  const toCollect = page.getByTestId('kpi-to-collect');

  // 1. Tableau Excel, avec un titre au-dessus des colonnes.
  await page.goto('/import');
  await page.getByLabel('Fichier Excel ou CSV').setInputFiles('tests/fixtures/factures.xlsx');
  await page.getByRole('button', { name: 'Importer' }).click();
  await expect(page.getByRole('status')).toContainText('2 factures ajoutées');
  await page.goto('/');
  await expect(toCollect).toContainText('1 480,50');

  // 2. PDF avec données jointes : lu, mais sans effet sur les totaux.
  const drop = async (files: Parameters<ReturnType<Page['getByLabel']>['setInputFiles']>[0]) => {
    await page.goto('/import');
    await page.getByLabel('Factures en PDF ou en photo').setInputFiles(files);
  };
  await drop('tests/fixtures/facture-f5001.pdf');
  await expect(page.getByText('Prête à vérifier.')).toBeVisible();
  await page.goto('/');
  await expect(toCollect).toContainText('1 480,50');
  await page.getByTestId('factures-a-verifier').getByRole('link', { name: '1 facture à vérifier' }).click();
  await page.getByRole('link', { name: /Dupont BTP/ }).click();
  await expect(page.getByLabel('Numéro de facture')).toHaveValue('F-5001');
  await expect(page.getByLabel('Montant TTC')).toHaveValue('1200,00');
  await expect(page.getByLabel('Échéance')).toHaveValue('2026-10-31');

  // 3. Une facture sans e-mail ne sera pas relancée : le dirigeant l'ajoute, puis confirme.
  await expect(page.getByText('cette facture ne pourra pas être relancée')).toBeVisible();
  await page.getByLabel('E-mail du client').fill('compta@dupont-e2e.fr');
  await expect(page.getByText('cette facture ne pourra pas être relancée')).toHaveCount(0);
  await page.getByRole('button', { name: 'Confirmer' }).click();
  await expect(page).toHaveURL(/\/factures\/(?!a-verifier)/);
  await expect(page.getByText('facture-f5001.pdf')).toBeVisible();
  await page.goto('/');
  await expect(toCollect).toContainText('2 680,50');

  // 4. Même fichier : reconnu.
  await drop('tests/fixtures/facture-f5001.pdf');
  await expect(page.getByText('Cette facture est déjà enregistrée.')).toBeVisible();

  // 5. PDF sans données jointes, sans IA : à remplir à la main, sur un téléphone ; puis écarté.
  await page.setViewportSize({ width: 390, height: 844 });
  await drop('tests/fixtures/facture-f4001.pdf');
  await expect(page.getByText('Prête à vérifier.')).toBeVisible();
  await fitsPhone(page);
  await page.getByRole('link', { name: 'Vérifier les factures' }).click();
  await expect(page.getByTestId('a-verifier')).toHaveCount(1);
  await fitsPhone(page);
  await page.getByTestId('a-verifier').getByRole('link').click();
  await expect(page.getByText("La lecture automatique n'est pas disponible")).toBeVisible();
  await expect(page.getByLabel('Numéro de facture')).toHaveValue('');
  await expect(page.getByRole('link', { name: 'Ouvrir le document' })).toBeVisible();
  await expect(page.getByTitle('Aperçu du document')).toBeHidden();
  await fitsPhone(page);
  await page.getByRole('button', { name: 'Écarter' }).click();
  await expect(page.getByText('Rien à vérifier.')).toBeVisible();

  // 6. E-mails entrants : refusés sans jeton, acceptés avec l'adresse des réglages.
  await page.goto('/reglages');
  const address = await page.getByLabel('Votre adresse de réception des factures').inputValue();
  expect(address).toMatch(/^factures\+parcours-sas-[a-z0-9]{6}@factures\.exemple\.test$/);
  await fitsPhone(page);
  const data = { items: [{ MessageId: '<e2e@mail>', From: { Address: 'x@ailleurs.fr' }, To: [{ Address: address }], Subject: 'Facture', Attachments: [] }] };
  expect((await request.post('/api/brevo/entrant', { data })).status()).toBe(401);
  const headers = { authorization: `Bearer ${process.env.BREVO_WEBHOOK_TOKEN}` };
  expect((await request.post('/api/brevo/entrant', { data, headers })).status()).toBe(200);
});
