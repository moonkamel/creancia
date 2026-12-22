import path from 'node:path';
import { Worker } from 'node:worker_threads';

const TIMEOUT_MS = 30_000;

export type PdfContent = { text: string; xml: string | null } | { error: 'ILLISIBLE' | 'PROTEGE' };

/** Texte d'un PDF et données de facture jointes, s'il y en a. Un fichier trop lourd à ouvrir est déclaré illisible. */
export function readPdf(bytes: Uint8Array): Promise<PdfContent> {
  return new Promise((resolve) => {
    const worker = new Worker(path.join(process.cwd(), 'src/server/invoices/pdf-worker.mjs'), {
      workerData: new Uint8Array(bytes),
      resourceLimits: { maxOldGenerationSizeMb: 256 },
      execArgv: [],
    });
    const finish = (result: PdfContent) => {
      clearTimeout(timer);
      resolve(result);
      void worker.terminate();
    };
    const timer = setTimeout(() => finish({ error: 'ILLISIBLE' }), TIMEOUT_MS);
    worker.once('message', finish);
    worker.once('error', (e: Error) => {
      console.error('[factures] PDF non ouvert :', e.message);
      finish({ error: 'ILLISIBLE' });
    });
    worker.once('exit', () => finish({ error: 'ILLISIBLE' }));
  });
}
