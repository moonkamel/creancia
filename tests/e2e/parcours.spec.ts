import { expect, test } from '@playwright/test';
import { loginAsNewCompany } from './session';

test('du fichier de factures à la facture soldée', async ({ page, context, baseURL }) => {
  await loginAsNewCompany(context, baseURL as string);

  await page.goto('/');
  await page.getByRole('link', { name: 'Importer des factures' }).first().click();
  await page.getByLabel('Fichier Excel ou CSV').setInputFiles('tests/fixtures/factures-excel-fr.csv');
  await page.getByRole('button', { name: 'Importer' }).click();
  await expect(page.getByRole('status')).toContainText('3 factures ajoutées');
  await page.getByRole('link', { name: 'Voir le tableau de bord' }).click();

  await expect(page.getByTestId('invoice-row')).toHaveCount(3);
  await expect(page.getByTestId('kpi-overdue')).toContainText('17 100,00');

  await page.getByRole('link', { name: /F-1001/ }).click();
  await expect(page.getByText('Votre client est-il commerçant ?')).toBeVisible();
  await page.getByRole('button', { name: 'Oui', exact: true }).click();
  await expect(
    page.getByText('Un ordre de payer sans procès est possible si vous prouvez que votre client a bien reçu la facture.'),
  ).toBeVisible();

  await page.getByText('Ajouter une pièce au dossier').click();
  await page.getByLabel('Type de pièce').selectOption('PREUVE_RECEPTION');
  await page.getByLabel('Fichier de la pièce').setInputFiles({
    name: 'accuse-reception.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4 test'),
  });
  await page.getByRole('button', { name: 'Ajouter la pièce' }).click();
  await expect(page.getByTestId('stage')).toHaveText('Prête pour la procédure');

  // Aucun jargon juridique visible hors du bloc « En savoir plus ».
  const visibleText = await page.evaluate(() => {
    const clone = document.body.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('details').forEach((d) => d.remove());
    return clone.innerText;
  });
  expect(visibleText).not.toMatch(/L126|L125|CPCE/);

  await page.getByText('Votre client a payé ?').click();
  await page.getByLabel('Montant reçu (€)').fill('4800');
  await page.getByLabel('Date du paiement').fill('2026-11-10');
  await page.getByRole('button', { name: 'Enregistrer le paiement' }).click();
  await expect(page.getByTestId('stage')).toHaveText('Soldée');

  await page.goto('/');
  await expect(page.getByTestId('kpi-overdue')).toContainText('12 300,00');
});
