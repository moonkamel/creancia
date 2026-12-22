// Ouvre un PDF dans un fil séparé, à la mémoire limitée : un fichier piégé n'emporte que ce fil.
// Fichier JavaScript simple, chargé par son chemin : ni Next ni tsx n'ont à le transformer.
import { parentPort, workerData } from 'node:worker_threads';

const MAX_PAGES = 20;
/** Aucune facture n'approche deux millions de caractères. */
const MAX_TEXT = 2_000_000;
const MAX_XML_BYTES = 2 * 1024 * 1024;
/** Aucun flux d'une facture de 10 Mo n'a besoin de plus une fois décompressé. */
const MAX_BUFFER = 64 * 1024 * 1024;
/** Noms imposés par les formats de facture électronique joints à un PDF. */
const XML_NAMES = ['factur-x.xml', 'zugferd-invoice.xml', 'xrechnung.xml'];

// Les limites d'un fil ne couvrent pas les tampons binaires : on refuse ici les tampons démesurés.
// Sans DecompressionStream, la bibliothèque décompresse elle-même, donc dans ces tampons.
delete globalThis.DecompressionStream;
for (const name of ['Uint8Array', 'Uint8ClampedArray', 'ArrayBuffer']) {
  globalThis[name] = new Proxy(globalThis[name], {
    construct(target, args, newTarget) {
      if (typeof args[0] === 'number' && args[0] > MAX_BUFFER) throw new Error('flux trop volumineux');
      return Reflect.construct(target, args, newTarget);
    },
  });
}

const { getDocumentProxy } = await import('unpdf');

async function pdfText(doc) {
  const pages = [];
  let length = 0;
  for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    const page = items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join('');
    length += page.length;
    if (length > MAX_TEXT) throw new Error('texte trop long');
    pages.push(page);
  }
  return pages.join('\n');
}

async function attachedXml(doc) {
  const attachments = await doc.getAttachments();
  for (const [id, a] of attachments ?? []) {
    if (!XML_NAMES.includes(a.filename.toLowerCase())) continue;
    // La liste ne donne que les noms : le contenu se demande pièce par pièce.
    const content = await doc.getAttachmentContent(id);
    if (content && content.byteLength <= MAX_XML_BYTES) return new TextDecoder().decode(content);
  }
  return null;
}

try {
  const doc = await getDocumentProxy(workerData, { verbosity: 0 });
  parentPort.postMessage({ text: await pdfText(doc), xml: await attachedXml(doc) });
} catch (e) {
  parentPort.postMessage({ error: e?.name === 'PasswordException' ? 'PROTEGE' : 'ILLISIBLE' });
}
