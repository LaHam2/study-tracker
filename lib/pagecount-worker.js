// Worker thread: counts PDF pages with pdf.js. Receives {id, path}, answers {id, pages, encrypted, error}.
import { parentPort } from 'node:worker_threads';
import fs from 'node:fs/promises';

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

parentPort.on('message', async ({ id, path }) => {
  try {
    const data = new Uint8Array(await fs.readFile(path));
    const task = pdfjs.getDocument({ data, isEvalSupported: false, disableFontFace: true, verbosity: 0 });
    const doc = await task.promise;
    const pages = doc.numPages;
    await task.destroy();
    parentPort.postMessage({ id, pages, encrypted: false, error: null });
  } catch (e) {
    const encrypted = e?.name === 'PasswordException';
    parentPort.postMessage({ id, pages: null, encrypted, error: encrypted ? null : String(e?.message || e).slice(0, 200) });
  }
});
