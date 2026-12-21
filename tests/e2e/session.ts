import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { BrowserContext } from '@playwright/test';

/** Crée directement en base un utilisateur, son entreprise (commerçante), une session et les taux 2026. */
export async function loginAsNewCompany(
  context: BrowserContext,
  baseURL: string,
  opts: { commercant?: 'OUI' | 'NON' | 'A_CONFIRMER'; siren?: string } = {},
): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  const orgId = `org_${randomUUID()}`;
  const userId = `user_${randomUUID()}`;
  const token = randomUUID();
  const siren = opts.siren ?? '552100554';
  await client.query('DELETE FROM "Organisation" WHERE siren = $1', [siren]);
  await client.query(
    `INSERT INTO "ReferenceRate"(start,"bceRefiPct","legalRateProPct") VALUES ('2026-01-01',2.15,3),('2026-07-01',2.4,3) ON CONFLICT DO NOTHING`,
  );
  await client.query(
    `INSERT INTO "Organisation"(id,siren,name,commercant) VALUES ($1,$2,'Parcours SAS',$3)`,
    [orgId, siren, opts.commercant ?? 'OUI'],
  );
  await client.query(`INSERT INTO "User"(id,email,"organisationId") VALUES ($1,$2,$3)`, [userId, `${userId}@exemple.fr`, orgId]);
  await client.query(`INSERT INTO "Session"("sessionToken","userId",expires) VALUES ($1,$2,now() + interval '1 day')`, [token, userId]);
  await client.end();
  await context.addCookies([{ name: 'authjs.session-token', value: token, url: baseURL }]);
}
