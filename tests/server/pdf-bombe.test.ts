import { deflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { readPdf } from '@/server/invoices/pdf';
import { buildInvoicePdf, invoiceXml } from '../helpers/facture-pdf';

/** PDF minimal dont le flux de page fait `content` une fois décompressé. */
function pdfWithPage(content: Buffer): Uint8Array {
  const packed = deflateSync(content);
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')];
  const offsets: number[] = [];
  const add = (n: number, body: Buffer) => {
    offsets[n] = parts.reduce((s, p) => s + p.length, 0);
    parts.push(Buffer.from(`${n} 0 obj\n`), body, Buffer.from('\nendobj\n'));
  };
  add(1, Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'));
  add(2, Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  add(3, Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>'));
  add(4, Buffer.concat([Buffer.from(`<< /Filter /FlateDecode /Length ${packed.length} >>\nstream\n`), packed, Buffer.from('\nendstream')]));
  const start = parts.reduce((s, p) => s + p.length, 0);
  parts.push(Buffer.from(`xref\n0 5\n0000000000 65535 f \n${[1, 2, 3, 4].map((n) => `${String(offsets[n]).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size 5 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`));
  return new Uint8Array(Buffer.concat(parts));
}

it('le PDF fabriqué pour ce test est bien lisible à taille normale', async () =>
  expect(await readPdf(pdfWithPage(Buffer.from('BT /F1 12 Tf 50 700 Td (Facture F-1) Tj ET')))).toMatchObject({ text: expect.stringContaining('Facture F-1') }));

it('texte démesuré une fois décompressé : illisible, sans faire tomber le serveur', async () => {
  const bomb = pdfWithPage(Buffer.from('BT /F1 12 Tf 50 700 Td (Facture F-1) Tj ET\n'.repeat(2_000_000)));
  expect(bomb.byteLength).toBeLessThan(10 * 1024 * 1024);
  const before = process.memoryUsage().rss;
  expect(await readPdf(bomb)).toEqual({ error: 'ILLISIBLE' });
  expect(process.memoryUsage().rss - before).toBeLessThan(700 * 1024 * 1024);
}, 60_000);

it('XML joint démesuré : ignoré ou refusé, jamais développé en mémoire', async () => {
  const bytes = await buildInvoicePdf({ text: 'Facture', xml: invoiceXml() + ' '.repeat(300 * 1024 * 1024) });
  const before = process.memoryUsage().rss;
  const res = await readPdf(bytes);
  expect('error' in res ? null : res.xml).toBeNull();
  expect(process.memoryUsage().rss - before).toBeLessThan(400 * 1024 * 1024);
}, 60_000);
