import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyCommercant, isValidSiren, lookupSiren } from '@/server/sirene';
import uniteLegale from '../fixtures/sirene-5710.json';
import siege from '../fixtures/sirene-siret-siege.json';

function fakeFetch(routes: Record<string, { status: number; body?: unknown }>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    const key = Object.keys(routes).find((k) => url.includes(k));
    const route = key ? routes[key] : { status: 404 };
    return new Response(route.body ? JSON.stringify(route.body) : null, { status: route.status });
  }) as typeof fetch;
}

describe('isValidSiren', () => {
  it('vérifie la clé de contrôle', () => {
    expect(isValidSiren('732829320')).toBe(true);
    expect(isValidSiren('732829321')).toBe(false);
    expect(isValidSiren('12345')).toBe(false);
  });
});

describe('classifyCommercant', () => {
  it('reconnaît les sociétés commerciales, associations et cas incertains', () => {
    expect(classifyCommercant('5710')).toBe('OUI');
    expect(classifyCommercant('1000')).toBe('A_CONFIRMER');
    expect(classifyCommercant('9220')).toBe('NON');
    expect(classifyCommercant('6540')).toBe('A_CONFIRMER');
  });
});

describe('lookupSiren', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('extrait le nom, l’adresse du siège et le statut', async () => {
    vi.stubEnv('INSEE_API_KEY', 'cle-de-test');
    const info = await lookupSiren(
      '732829320',
      fakeFetch({
        '/siren/732829320': { status: 200, body: uniteLegale },
        '/siret/73282932000015': { status: 200, body: siege },
      }),
    );
    expect(info).toEqual({
      siren: '732829320',
      name: 'ATELIER VERT',
      address: '12 RUE DES LILAS, 69003 LYON',
      legalCategory: '5710',
      commercant: 'OUI',
    });
  });

  it('renvoie null si le SIREN est inconnu', async () => {
    vi.stubEnv('INSEE_API_KEY', 'cle-de-test');
    expect(await lookupSiren('732829320', fakeFetch({}))).toBeNull();
  });

  it('renvoie null sans appel réseau quand la clé est absente', async () => {
    vi.stubEnv('INSEE_API_KEY', '');
    const spy = vi.fn();
    expect(await lookupSiren('732829320', spy as unknown as typeof fetch)).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
});
