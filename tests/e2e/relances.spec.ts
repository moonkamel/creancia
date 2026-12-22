import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { mailsTo } from './helpers';
import { loginAsNewCompany } from './session';

/** Lance un passage du moteur de relances sur la base de test, à la date donnée. */
function tick(date: string): void {
  execFileSync('npx', ['tsx', 'scripts/tick.ts', date], { env: process.env, stdio: 'pipe' });
}

test('relances : préavis la veille, facture payée retirée, rappel envoyé', async ({ page, context, baseURL }) => {
  const boss = await loginAsNewCompany(context, baseURL as string, { siren: '732829320', iban: 'FR7630006000011234567890189' });

  await page.goto('/import');
  await page.getByLabel('Fichier Excel ou CSV').setInputFiles('tests/fixtures/factures-relances.csv');
  await page.getByRole('button', { name: 'Importer' }).click();
  await expect(page.getByRole('status')).toContainText('2 factures ajoutées');

  await page.goto('/relances');
  const activation = page.getByTestId('activation');
  await activation.getByLabel("J'ai relu ces modèles", { exact: false }).check();
  await activation.getByRole('button', { name: 'Activer les relances automatiques' }).click();
  await expect(activation.getByRole('button', { name: /Désactiver/ })).toBeVisible();

  // Veille du premier envoi : le dirigeant reçoit le préavis, les clients rien.
  tick('2026-11-15');
  const bossMails = mailsTo(boss);
  expect(bossMails).toHaveLength(1);
  expect(bossMails[0].subject).toContain('Demain');
  const links = [...bossMails[0].text.matchAll(/https?:\/\/\S+\/v\/\S+/g)].map((m) => m[0]);
  expect(links).toHaveLength(2);
  expect(mailsTo('compta@lumen-e2e.fr')).toHaveLength(0);

  // Le client de F-2002 a payé entre-temps : le dirigeant le signale depuis le lien.
  let orionLink: string | null = null;
  for (const link of links) {
    await page.goto(new URL(link).pathname);
    if (await page.getByText('F-2002').first().isVisible()) {
      orionLink = link;
      break;
    }
  }
  expect(orionLink).not.toBeNull();
  await page.getByRole('button', { name: 'Cette facture est déjà payée' }).click();
  await expect(page.getByText('Facture soldée')).toBeVisible();
  await expect(page.getByText(/Annulée/)).toBeVisible();

  // Jour de l'envoi : seul le client de F-2001 est relancé.
  tick('2026-11-16');
  const lumen = mailsTo('compta@lumen-e2e.fr');
  expect(lumen).toHaveLength(1);
  expect(lumen[0].text).toContain('F-2001');
  expect(lumen[0].text).toContain('FR76 3000 6000 0112 3456 7890 189');
  expect(mailsTo('factures@orion-e2e.fr')).toHaveLength(0);

  await page.goto('/');
  await page.getByRole('link', { name: /F-2001/ }).click();
  await expect(page.getByTestId('relances')).toContainText('Envoyée');
  await page.goto('/');
  await page.getByRole('link', { name: /F-2002/ }).click();
  await expect(page.getByTestId('relances')).toContainText('Facture soldée');
});
