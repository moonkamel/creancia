import { expect, test, type Page } from '@playwright/test';
import { loginAsNewCompany } from './session';

async function importFixture(page: Page) {
  await page.goto('/import');
  await page.getByLabel('Fichier CSV').setInputFiles('tests/fixtures/factures-excel-fr.csv');
  await page.getByRole('button', { name: 'Importer' }).click();
  await expect(page.getByRole('status')).toContainText('3 factures ajoutées');
  await page.goto('/');
}

test("une entreprise au statut incertain peut le confirmer depuis la fiche facture", async ({ page, context, baseURL }) => {
  await loginAsNewCompany(context, baseURL as string, { commercant: 'A_CONFIRMER', siren: '443061841' });
  await importFixture(page);
  await page.getByRole('link', { name: /F-1001/ }).click();
  await page.getByRole('button', { name: 'Oui', exact: true }).click();
  await expect(page.getByText('Confirmez si votre entreprise est commerçante pour choisir la bonne procédure.')).toBeVisible();
  await expect(page.getByText('Votre entreprise est-elle commerçante ?')).toBeVisible();
  await page.getByRole('button', { name: 'Oui, mon entreprise est commerçante' }).click();
  await expect(
    page.getByText('Un ordre de payer sans procès est possible si vous prouvez que votre client a bien reçu la facture.'),
  ).toBeVisible();
});

test('accepte une pièce scannée de plus de 1 Mo', async ({ page, context, baseURL }) => {
  await loginAsNewCompany(context, baseURL as string, { siren: '542065479' });
  await importFixture(page);
  await page.getByRole('link', { name: /F-1001/ }).click();
  await page.getByLabel('Type de pièce').selectOption('PREUVE_LIVRAISON');
  await page.getByLabel('Fichier de la pièce').setInputFiles({
    name: 'bon-de-livraison-scanne.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2_500_000, 0x25)]),
  });
  await page.getByRole('button', { name: 'Ajouter la pièce' }).click();
  await expect(page.getByText('bon-de-livraison-scanne.pdf')).toBeVisible();
});
