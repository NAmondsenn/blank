// A PDF that couldn't be read, in words fit to show. The PDF reader (pdf.ts) throws it and the pages' helpers (topic.ts)
// word it. It has a module of its own because pdf.ts can't be loaded by Node, where test/topic.test.mjs runs topic.ts
// (pdf.ts takes its worker as a Vite `?url` import), and so that the reader pulls in nothing of the pages' helpers.
export class PdfReadError extends Error {}
