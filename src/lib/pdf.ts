/**
 * One pdf.js entry point. The worker URL is resolved through Vite so the parser and its worker
 * stay part of the local bundle; every caller shares the same configuration.
 */
export async function loadPdfjs() {
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfjs;
}
