import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { saveUpload } from '@/server/storage';

const ORG = 'org-test-stockage';

const PDF_HEADER = Buffer.from('%PDF-1.4\n');

function file(name: string, size: number, type: string): File {
  const bytes = new Uint8Array(size);
  if (type === 'application/pdf') bytes.set(PDF_HEADER.subarray(0, Math.min(size, PDF_HEADER.length)));
  return new File([bytes], name, { type });
}

describe('saveUpload', () => {
  afterAll(() => rmSync(path.resolve(process.env.UPLOAD_DIR as string, ORG), { recursive: true, force: true }));

  it('enregistre un PDF dans le dossier de l’entreprise', async () => {
    const { path: saved } = await saveUpload(ORG, file('preuve.pdf', 1000, 'application/pdf'));
    expect(saved.startsWith(path.resolve(process.env.UPLOAD_DIR as string, ORG))).toBe(true);
    expect(existsSync(saved)).toBe(true);
  });

  it('chemin enregistré absolu : il ne dépend pas du dossier de lancement', async () => {
    const { path: saved } = await saveUpload(ORG, file('preuve.pdf', 100, 'application/pdf'));
    expect(path.isAbsolute(saved)).toBe(true);
  });

  it('vérifie le contenu, pas seulement le type annoncé par le navigateur', async () => {
    const fake = new File([Buffer.from('MZ\x90\x00 programme')], 'facture.pdf', { type: 'application/pdf' });
    await expect(saveUpload(ORG, fake)).rejects.toThrow(/ne correspond pas/);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
    await expect(saveUpload(ORG, new File([png], 'photo.jpg', { type: 'image/jpeg' }))).rejects.toThrow(/ne correspond pas/);
    expect((await saveUpload(ORG, new File([png], 'photo.png', { type: 'image/png' }))).path).toMatch(/photo\.png$/);
    const eml = Buffer.from('From: client@x.fr\r\nSubject: Re: facture\r\n\r\nBonjour');
    expect((await saveUpload(ORG, new File([eml], 'reponse.eml', { type: '' }))).path).toMatch(/reponse\.eml$/);
  });

  it('refuse un exécutable', async () => {
    await expect(saveUpload(ORG, file('virus.exe', 10, 'application/x-msdownload'))).rejects.toThrow(/type/i);
  });

  it('refuse un fichier de plus de 10 Mo', async () => {
    await expect(saveUpload(ORG, file('gros.pdf', 11 * 1024 * 1024, 'application/pdf'))).rejects.toThrow(/10 Mo/);
  });

  it('neutralise les chemins dans le nom du fichier', async () => {
    const { path: saved } = await saveUpload(ORG, file('../../x.pdf', 10, 'application/pdf'));
    expect(path.dirname(saved)).toBe(path.resolve(process.env.UPLOAD_DIR as string, ORG));
    expect(path.basename(saved)).not.toContain('/');
    expect(path.basename(saved)).toMatch(/x\.pdf$/);
  });
});
