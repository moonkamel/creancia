import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { saveUpload } from '@/server/storage';

const ORG = 'org-test-stockage';

function file(name: string, size: number, type: string): File {
  return new File([new Uint8Array(size)], name, { type });
}

describe('saveUpload', () => {
  afterAll(() => rmSync(path.join(process.env.UPLOAD_DIR as string, ORG), { recursive: true, force: true }));

  it('enregistre un PDF dans le dossier de l’entreprise', async () => {
    const { path: saved } = await saveUpload(ORG, file('preuve.pdf', 1000, 'application/pdf'));
    expect(saved.startsWith(path.join(process.env.UPLOAD_DIR as string, ORG))).toBe(true);
    expect(existsSync(saved)).toBe(true);
  });

  it('refuse un exécutable', async () => {
    await expect(saveUpload(ORG, file('virus.exe', 10, 'application/x-msdownload'))).rejects.toThrow(/type/i);
  });

  it('refuse un fichier de plus de 10 Mo', async () => {
    await expect(saveUpload(ORG, file('gros.pdf', 11 * 1024 * 1024, 'application/pdf'))).rejects.toThrow(/10 Mo/);
  });

  it('neutralise les chemins dans le nom du fichier', async () => {
    const { path: saved } = await saveUpload(ORG, file('../../x.pdf', 10, 'application/pdf'));
    expect(path.dirname(saved)).toBe(path.join(process.env.UPLOAD_DIR as string, ORG));
    expect(path.basename(saved)).not.toContain('/');
    expect(path.basename(saved)).toMatch(/x\.pdf$/);
  });
});
