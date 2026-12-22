/** Refabrique les fichiers fictifs du parcours d'import : `npx tsx tests/helpers/fixtures-factures.ts`. */
import { writeFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { buildInvoicePdf, invoiceXml } from './facture-pdf';

const SELLER = { sellerName: 'Parcours SAS', sellerId: '542051180' };

const book = new ExcelJS.Workbook();
const sheet = book.addWorksheet('Factures');
[
  ['Export du 15/11/2026'],
  [],
  ['N° facture', 'Client', 'Date facture', 'Échéance', 'Montant TTC'],
  ['F-6001', 'Garage Martin', new Date(Date.UTC(2026, 9, 1)), new Date(Date.UTC(2026, 9, 31)), 480.5],
  ['F-6002', 'Hôtel du Parc', new Date(Date.UTC(2026, 9, 5)), new Date(Date.UTC(2026, 10, 4)), 1000],
].forEach((r) => sheet.addRow(r));

async function main() {
  writeFileSync('tests/fixtures/factures.xlsx', Buffer.from(await book.xlsx.writeBuffer()));
  writeFileSync(
    'tests/fixtures/facture-f5001.pdf',
    await buildInvoicePdf({ text: 'Parcours SAS\nFacture F-5001 du 01/10/2026\nDupont BTP\nTotal TTC 1 200,00 €\nÉchéance 31/10/2026', xml: invoiceXml(SELLER) }),
  );
}
void main();
