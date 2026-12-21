import { expect, test } from '@playwright/test';
import { lastMail, magicLink } from './helpers';

test('un dirigeant se connecte et crée son entreprise', async ({ page }) => {
  await page.goto('/connexion');
  await page.getByLabel('Votre adresse e-mail').fill('test@exemple.fr');
  await page.getByRole('button', { name: 'Recevoir mon lien de connexion' }).click();
  await expect(page.getByText('Vérifiez votre boîte mail')).toBeVisible();

  const mail = lastMail();
  expect(mail.to).toBe('test@exemple.fr');
  await page.goto(magicLink(mail.text));

  await expect(page).toHaveURL(/\/demarrage/);
  await page.getByLabel('Numéro SIREN').fill('732829320');
  await page.getByRole('button', { name: 'Continuer' }).click();

  // Sans clé INSEE, la saisie manuelle prend le relais.
  await expect(page.getByLabel("Nom de l'entreprise")).toBeVisible();
  await page.getByLabel("Nom de l'entreprise").fill('Atelier Vert');
  await page.getByLabel('Oui, elle est commerçante').check();
  await page.getByLabel('Cordial').check();
  await page.getByRole('button', { name: 'Activer Créancia' }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: 'Tableau de bord' })).toBeVisible();
});

test('le tableau de bord tient sur un écran de téléphone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/connexion');
  await page.getByLabel('Votre adresse e-mail').fill('test@exemple.fr');
  await page.getByRole('button', { name: 'Recevoir mon lien de connexion' }).click();
  await expect(page.getByText('Vérifiez votre boîte mail')).toBeVisible();
  await page.goto(magicLink(lastMail().text));
  await expect(page.getByRole('heading', { name: 'Tableau de bord' })).toBeVisible();
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(375);
});
