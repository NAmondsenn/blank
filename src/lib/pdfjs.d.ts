// The legacy build runs in today's browsers (the modern one needs Map.getOrInsertComputed); same API, same types.
declare module 'pdfjs-dist/legacy/build/pdf.mjs' {
  export * from 'pdfjs-dist'
}
