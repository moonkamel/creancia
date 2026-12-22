import { expect, test, type Page } from '@playwright/test';
import { loginAsNewCompany } from './session';

async function importFixture(page: Page) {
  await page.goto('/import');
  await page.getByLabel('Fichier Excel ou CSV').setInputFiles('tests/fixtures/factures-excel-fr.csv');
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
  await page.getByText('Ajouter une pièce au dossier').click();
  await page.getByLabel('Type de pièce').selectOption('PREUVE_LIVRAISON');
  await page.getByLabel('Fichier de la pièce').setInputFiles({
    name: 'bon-de-livraison-scanne.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2_500_000, 0x25)]),
  });
  await page.getByRole('button', { name: 'Ajouter la pièce' }).click();
  await expect(page.getByText('bon-de-livraison-scanne.pdf')).toBeVisible();
});

test('réimport annonçant moins de paiements : rien n’est effacé sans confirmation', async ({ page, context, baseURL }) => {
  await loginAsNewCompany(context, baseURL as string, { siren: '552032534' });
  const importPaid = async (paid: string) => {
    await page.goto('/import');
    await page.getByLabel('Fichier Excel ou CSV').setInputFiles({
      name: 'factures.csv', mimeType: 'text/csv',
      buffer: Buffer.from(`N° facture;Client;Date;Montant TTC;Déjà payé\nF-77;Dupont;01/09/2026;1000,00;${paid}\n`),
    });
    await page.getByRole('button', { name: 'Importer' }).click();
  };
  await importPaid('400,00');
  await expect(page.getByRole('status')).toContainText('1 facture ajoutée');
  await importPaid('0');
  await expect(page.getByRole('status')).toContainText("Rien n'a été effacé");
  await page.getByRole('button', { name: 'Appliquer les montants du fichier' }).click();
  await expect(page.getByRole('status')).not.toContainText('Rien n');
  await page.goto('/');
  await expect(page.getByRole('link', { name: /F-77/ })).toBeVisible();
});
