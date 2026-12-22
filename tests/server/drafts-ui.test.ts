import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DraftValues } from '@/domain/draft';
import { prisma } from '@/server/db';
import { readDraft, receiveDraft } from '@/server/invoices/drafts';
import { createOrg, resetDb } from '../helpers/db';
import { buildInvoicePdf, invoiceXml } from '../helpers/facture-pdf';

const session = { orgId: '' };
vi.mock('@/server/session', () => ({
  requireOrganisation: async () => ({
    user: { email: 'marie@atelier.fr' },
    role: 'DIRIGEANT',
    organisation: await (await import('@/server/db')).prisma.organisation.findUniqueOrThrow({ where: { id: session.orgId } }),
  }),
}));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); } }));

const { GET } = await import('@/app/factures/a-verifier/[id]/fichier/route');
const { confirmDraftAction, uploadInvoiceAction } = await import('@/app/factures/a-verifier/actions');
const { runImport } = await import('@/app/import/actions');
const { VerifyForm } = await import('@/app/factures/a-verifier/[id]/VerifyForm');

const get = (id: string) => GET(new Request('http://localhost/'), { params: Promise.resolve({ id }) });
const values: DraftValues = {
  number: 'F-5001', clientName: 'Dupont BTP', clientSiren: '', clientEmail: 'compta@dupont.fr', issueDate: '2026-10-01', dueDate: '2026-10-31',
  amountTtc: '1200,00', alreadyPaid: '',
};

async function draft(xml = invoiceXml()): Promise<string> {
  const { draftId } = await receiveDraft(session.orgId, { bytes: await buildInvoicePdf({ text: 'Facture', xml }), originalName: 'facture é.pdf', mimeType: 'application/pdf', source: 'DEPOT' }, 'marie');
  await readDraft(draftId, { reader: null });
  return draftId;
}

beforeEach(async () => {
  await resetDb();
  session.orgId = (await createOrg()).id;
});

describe('fichier d’une facture à vérifier', () => {
  it('servi à son entreprise, jamais interprété ni mis en cache', async () => {
    const res = await get(await draft());
    expect(res.status).toBe(200);
    expect(Object.fromEntries(res.headers)).toMatchObject({
      'content-type': 'application/pdf', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store',
      'content-disposition': expect.stringMatching(/^inline/),
    });
    expect(new TextDecoder().decode((await res.arrayBuffer()).slice(0, 5))).toBe('%PDF-');
  });
  it('introuvable pour une autre entreprise', async () => {
    const id = await draft();
    session.orgId = (await createOrg({ siren: '552100554', name: 'Autre' })).id;
    expect((await get(id)).status).toBe(404);
  });
});

describe('actions', () => {
  const form = (file: File) => { const f = new FormData(); f.set('fichier', file); f.set('entreprise', session.orgId); return f; };
  it('dépôt : lu dans la foulée ; second dépôt reconnu ; mauvais fichier expliqué', async () => {
    const bytes = (await buildInvoicePdf({ text: 'Facture', xml: invoiceXml() })) as Uint8Array<ArrayBuffer>;
    const file = () => new File([bytes], 'f.pdf', { type: 'application/pdf' });
    expect(await uploadInvoiceAction(form(file()))).toMatchObject({ outcome: 'NOUVELLE' });
    expect((await prisma.invoiceDraft.findFirstOrThrow()).status).toBe('A_VERIFIER');
    expect(await uploadInvoiceAction(form(file()))).toMatchObject({ outcome: 'DEJA_RECUE' });
    expect(await uploadInvoiceAction(form(new File(['x'], 'f.docx', { type: 'application/msword' })))).toEqual({ error: expect.stringContaining('PDF, PNG ou JPEG') });
  });
  it('dépôt ou tableau depuis une page ouverte sur une autre entreprise : refusé', async () => {
    const f = form(new File(['x'], 'f.pdf', { type: 'application/pdf' }));
    f.set('entreprise', 'autre');
    expect(await uploadInvoiceAction(f)).toEqual({ error: expect.stringMatching(/entreprise/) });
    expect(await runImport('autre', 'a;b', {} as never)).toEqual({ error: expect.stringMatching(/entreprise/) });
    expect(await prisma.invoiceDraft.count()).toBe(0);
  });
  it('confirmation : facture suivante s’il en reste, sinon la fiche créée', async () => {
    const [a, b] = [await draft(), await draft(invoiceXml({ number: 'F-5002' }))];
    await expect(confirmDraftAction(a, values, false)).rejects.toThrow(`REDIRECT /factures/a-verifier/${b}`);
    await expect(confirmDraftAction(b, { ...values, number: 'F-5002' }, false)).rejects.toThrow(/^REDIRECT \/factures\/(?!a-verifier)/);
  });
  it('numéro saisi déjà utilisé : l’écran propose de joindre le document', async () => {
    const [a, b] = [await draft(), await draft(invoiceXml({ number: 'F-5002' }))];
    await confirmDraftAction(a, values, false).catch(() => undefined);
    expect(await confirmDraftAction(b, values, false)).toEqual({ error: expect.stringContaining('existe déjà'), exists: { number: 'F-5001', clientName: 'Dupont BTP', amountTtc: 120000 } });
  });
});

describe('formulaire de vérification', () => {
  const EXISTING = { number: 'F-5001', clientName: 'Garage Martin', amountTtc: 480000 };
  const render = (over: object = {}) =>
    renderToStaticMarkup(createElement(VerifyForm, { draftId: 'd1', values, checks: { mustAck: [], toCheck: [] }, unconfirmed: [], existing: null, ...over }));

  it('rien à signaler : pas de case à cocher', () => {
    const html = render();
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain('à vérifier');
    expect(html).not.toContain('ne pourra pas être relancée');
    expect(html).toContain('value="1200,00"');
  });
  it('facture fournisseur : raison affichée et case obligatoire', () => {
    const html = render({ checks: { mustAck: ['Cette facture semble émise par Bois & Co, pas par votre entreprise.'], toCheck: [] } });
    expect(html).toContain('Bois &amp; Co');
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*required|<input[^>]*required[^>]*type="checkbox"/);
    expect(html).toContain('J&#x27;ai vérifié : c&#x27;est une facture en euros, émise par mon entreprise.');
  });
  it('valeur non retrouvée : un texte sur le champ, pas une couleur seule', () => {
    const html = render({ unconfirmed: ['amountTtc'], checks: { mustAck: [], toCheck: ['Montant à vérifier : x'] } });
    expect(html).toContain('Montant TTC (à vérifier)');
    expect(html).toContain('Montant à vérifier : x');
  });
  it('sans e-mail du client : conséquence expliquée', () =>
    expect(render({ values: { ...values, clientEmail: '' } })).toContain('Sans adresse e-mail, cette facture ne pourra pas être relancée.'));
  it('facture déjà enregistrée : proposer de joindre plutôt que confirmer', () => {
    const html = render({ existing: EXISTING });
    expect(html).toContain('Joindre à la facture F-5001');
    expect(html).not.toContain('Confirmer');
    expect(html).toContain('Garage Martin');
  });
  it('facture déjà enregistrée et document douteux : la case reste demandée', () =>
    expect(render({ existing: EXISTING, checks: { mustAck: ['Avoir.'], toCheck: [] } })).toContain('type="checkbox"'));
  it('e-mail vidé mais client déjà connu : dire à quelle adresse il sera relancé', () => {
    const html = render({ values: { ...values, clientEmail: '' }, knownClients: [{ name: 'Dupont BTP', email: 'jean@dupont.fr' }] });
    expect(html).toContain('sera relancé à jean@dupont.fr');
    expect(html).not.toContain('ne pourra pas être relancée');
  });
});
