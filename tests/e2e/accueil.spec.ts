import { expect, test } from '@playwright/test';

test('page d’accueil : le visiteur calcule son dû, sans compte, puis va vers l’inscription', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Vos factures payées');
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toHaveCount(0);

  // Date figée au 15/11/2026 : 30 jours à 2,40 % + 10 points sur 10 000 €, plus 40 €.
  const simulator = page.getByTestId('simulateur');
  await simulator.getByLabel('Montant de la facture').fill('10 000');
  await simulator.getByLabel('Date d’échéance').fill('2026-10-16');
  await expect(simulator.getByRole('status')).toContainText(/10\s141,92\s€/);
  await expect(simulator).toContainText('30 jours');

  await simulator.getByLabel('Date d’échéance').fill('2026-12-01');
  await expect(simulator.getByRole('status')).toContainText('pas encore en retard');
  await simulator.getByLabel('Date d’échéance').fill('2020-01-01');
  await expect(simulator.getByRole('status')).toContainText('cinq ans');
  await simulator.getByLabel('Montant de la facture').fill('abc');
  await expect(simulator.getByRole('status')).toContainText('Indiquez un montant');

  await expect(page.getByRole('region', { name: 'Gratuit pendant le lancement' })).toContainText(/29\s€\s*HT par mois/);

  await page.getByRole('link', { name: 'Commencer gratuitement' }).first().click();
  await expect(page).toHaveURL(/\/connexion$/);
});

test('page d’accueil : tient sur un petit téléphone, et les autres pages exigent toujours un compte', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  for (const path of ['/import', '/relances', '/reglages']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/connexion$/);
  }
});
