import { XMLParser } from 'fast-xml-parser';
import { isValidISODate } from '@/domain/dates';
import type { ReadInvoice } from '@/domain/draft';
import type { Cents, ISODate } from '@/domain/types';
import { isValidSiren } from '@/server/sirene';

/** Un élément XML : objet, texte seul, ou tableau s'il est répété. */
type Node = unknown;

const list = (n: Node): Node[] => (n === undefined || n === null ? [] : Array.isArray(n) ? n : [n]);

function at(node: Node, ...path: string[]): Node {
  let current = node;
  for (const key of path) {
    const [first] = list(current);
    if (typeof first !== 'object' || first === null) return undefined;
    current = (first as Record<string, Node>)[key];
  }
  return current;
}

function text(node: Node): string | null {
  const [first] = list(node);
  const value = typeof first === 'object' && first !== null ? (first as Record<string, Node>)['#text'] : first;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function date(node: Node): ISODate | null {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(text(node) ?? '');
  const iso = m ? `${m[1]}-${m[2]}-${m[3]}` : '';
  return isValidISODate(iso) ? iso : null;
}

function amount(node: Node): Cents | null {
  const value = text(node);
  return value && /^-?\d+(\.\d+)?$/.test(value) ? Math.round(Number(value) * 100) : null;
}

/** SIREN, ou SIRET dont on garde les 9 premiers chiffres. */
function siren(node: Node): string | null {
  const digits = (text(node) ?? '').replace(/\s/g, '');
  const candidate = digits.length === 14 ? digits.slice(0, 9) : digits;
  return isValidSiren(candidate) ? candidate : null;
}

/** SIREN de l'entreprise, sinon celui que contient son numéro de TVA français. */
function partySiren(party: Node): string | null {
  const direct = siren(at(party, 'SpecifiedLegalOrganization', 'ID'));
  if (direct) return direct;
  for (const registration of list(at(party, 'SpecifiedTaxRegistration'))) {
    const vat = /^FR[0-9A-Z]{2}(\d{9})$/i.exec((text(at(registration, 'ID')) ?? '').replace(/\s/g, ''));
    if (vat && isValidSiren(vat[1])) return vat[1];
  }
  return null;
}

function kind(code: string | null): ReadInvoice['kind'] {
  if (code === null) return null;
  if (['381', '261'].includes(code)) return 'AVOIR';
  if (['380', '384', '386', '389', '751'].includes(code)) return 'FACTURE';
  return 'AUTRE';
}

function email(party: Node): string | null {
  for (const uri of list(at(party, 'URIUniversalCommunication', 'URIID'))) {
    const value = text(uri);
    if ((uri as Record<string, unknown>)?.['@_schemeID'] === 'EM' && value && /^\S+@\S+\.\S+$/.test(value)) return value;
  }
  return null;
}

/** Données jointes à une facture électronique (format CII). `null` si elles n'en décrivent pas une. */
export function parseFacturX(xml: string): ReadInvoice | null {
  let root: Node;
  try {
    const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false });
    root = at(parser.parse(xml), 'CrossIndustryInvoice');
  } catch {
    return null; // XML cassé, ou entité externe refusée
  }
  const doc = at(root, 'ExchangedDocument');
  const agreement = at(root, 'SupplyChainTradeTransaction', 'ApplicableHeaderTradeAgreement');
  const settlement = at(root, 'SupplyChainTradeTransaction', 'ApplicableHeaderTradeSettlement');
  const totals = at(settlement, 'SpecifiedTradeSettlementHeaderMonetarySummation');
  const number = text(at(doc, 'ID'));
  const amountTtc = amount(at(totals, 'GrandTotalAmount'));
  if (!number || amountTtc === null) return null;
  const seller = at(agreement, 'SellerTradeParty');
  const buyer = at(agreement, 'BuyerTradeParty');
  const dues = list(at(settlement, 'SpecifiedTradePaymentTerms'))
    .map((terms) => date(at(terms, 'DueDateDateTime', 'DateTimeString')))
    .filter((d): d is ISODate => d !== null)
    .sort();
  return {
    kind: kind(text(at(doc, 'TypeCode'))),
    number,
    currency: text(at(settlement, 'InvoiceCurrencyCode')),
    issueDate: date(at(doc, 'IssueDateTime', 'DateTimeString')),
    dueDate: dues.at(-1) ?? null,
    amountTtc,
    alreadyPaid: amount(at(totals, 'TotalPrepaidAmount')),
    sellerName: text(at(seller, 'Name')),
    sellerSiren: partySiren(seller),
    buyerName: text(at(buyer, 'Name')),
    buyerSiren: partySiren(buyer),
    buyerEmail: email(buyer),
    unconfirmed: [],
  };
}
