import { PDFDocument, StandardFonts } from 'pdf-lib';

/** PDF de facture fictif ; `text` est écrit ligne à ligne, `xml` est joint comme le font les logiciels de facturation. */
export async function buildInvoicePdf(o: { text: string; xml?: string; xmlName?: string }): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage();
  o.text.split('\n').forEach((line, i) => page.drawText(line, { x: 40, y: 780 - i * 20, size: 12, font }));
  if (o.xml) await doc.attach(new TextEncoder().encode(o.xml), o.xmlName ?? 'factur-x.xml', { mimeType: 'text/xml' });
  return doc.save();
}

export interface XmlFields {
  number?: string;
  type?: string;
  sellerName?: string;
  sellerId?: string;
  buyerName?: string;
  buyerId?: string;
  buyerEmail?: string;
  currency?: string;
  due?: string | string[] | null;
  total?: string | null;
  prepaid?: string;
}

/** Données jointes au format CII, réduites aux champs que Créancia lit. */
export function invoiceXml(f: XmlFields = {}): string {
  const dues = f.due === null ? [] : [f.due ?? '20261031'].flat();
  const terms = dues.map((d) => `<ram:SpecifiedTradePaymentTerms><ram:DueDateDateTime><udt:DateTimeString format="102">${d}</udt:DateTimeString></ram:DueDateDateTime></ram:SpecifiedTradePaymentTerms>`);
  const email = f.buyerEmail ? `<ram:URIUniversalCommunication><ram:URIID schemeID="EM">${f.buyerEmail}</ram:URIID></ram:URIUniversalCommunication>` : '';
  const total = f.total === null ? '' : `<ram:GrandTotalAmount>${f.total ?? '1200.00'}</ram:GrandTotalAmount>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
<rsm:ExchangedDocument><ram:ID>${f.number ?? 'F-5001'}</ram:ID><ram:TypeCode>${f.type ?? '380'}</ram:TypeCode><ram:IssueDateTime><udt:DateTimeString format="102">20261001</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument>
<rsm:SupplyChainTradeTransaction>
<ram:ApplicableHeaderTradeAgreement>
<ram:SellerTradeParty><ram:Name>${f.sellerName ?? 'Atelier Vert'}</ram:Name><ram:SpecifiedLegalOrganization><ram:ID schemeID="0002">${f.sellerId ?? '732829320'}</ram:ID></ram:SpecifiedLegalOrganization></ram:SellerTradeParty>
<ram:BuyerTradeParty><ram:Name>${f.buyerName ?? 'Dupont BTP'}</ram:Name><ram:SpecifiedLegalOrganization><ram:ID schemeID="0002">${f.buyerId ?? '552100554'}</ram:ID></ram:SpecifiedLegalOrganization>${email}</ram:BuyerTradeParty>
</ram:ApplicableHeaderTradeAgreement>
<ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>${f.currency ?? 'EUR'}</ram:InvoiceCurrencyCode>${terms.join('')}
<ram:SpecifiedTradeSettlementHeaderMonetarySummation>${total}<ram:TotalPrepaidAmount>${f.prepaid ?? '0.00'}</ram:TotalPrepaidAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>
</ram:ApplicableHeaderTradeSettlement>
</rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;
}
