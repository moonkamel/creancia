import { getDocumentProxy } from 'unpdf';

const MAX_PAGES = 20;
const MAX_XML_BYTES = 2 * 1024 * 1024;
/** Noms imposés par les formats de facture électronique joints à un PDF. */
const XML_NAMES = ['factur-x.xml', 'zugferd-invoice.xml', 'xrechnung.xml'];

export type PdfContent = { text: string; xml: string | null } | { error: 'ILLISIBLE' | 'PROTEGE' };

type Doc = Awaited<ReturnType<typeof getDocumentProxy>>;

async function pdfText(doc: Doc): Promise<string> {
  const pages: string[] = [];
  for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    pages.push(items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join(''));
  }
  return pages.join('\n');
}

async function attachedXml(doc: Doc): Promise<string | null> {
  const attachments = await doc.getAttachments();
  for (const [id, a] of attachments ?? []) {
    if (!XML_NAMES.includes(a.filename.toLowerCase())) continue;
    // La liste ne donne que les noms : le contenu se demande pièce par pièce.
    const content = (await doc.getAttachmentContent(id)) as Uint8Array | null;
    if (content && content.byteLength <= MAX_XML_BYTES) return new TextDecoder().decode(content);
  }
  return null;
}

/** Texte d'un PDF et données de facture jointes, s'il y en a. */
export async function readPdf(bytes: Uint8Array): Promise<PdfContent> {
  let doc: Doc | null = null;
  try {
    // Copie : la bibliothèque peut vider le tampon qu'on lui donne.
    doc = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
    return { text: await pdfText(doc), xml: await attachedXml(doc) };
  } catch (e) {
    return { error: (e as Error).name === 'PasswordException' ? 'PROTEGE' : 'ILLISIBLE' };
  } finally {
    await doc?.loadingTask.destroy();
  }
}
