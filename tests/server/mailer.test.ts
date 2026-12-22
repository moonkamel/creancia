import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendMail } from '@/server/mailer';

describe('sendMail', () => {
  afterEach(() => vi.unstubAllEnvs());

  it("refuse d'écrire les messages (et donc les liens de connexion) en clair en production", async () => {
    vi.stubEnv('NODE_ENV', 'production');
    await expect(sendMail({ to: 'a@b.fr', subject: 's', text: 'https://lien', html: '' })).rejects.toThrow(/transport/i);
  });
});
