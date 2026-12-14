# Blank

Active recall for the study series (Tidal, Notes, GetFlashed): read something, it disappears, write down everything you
remember, tick what you got, go again. Design: vault `projects/blank/2026-12-13-blank-design.md`.

- Page: Vite, React and TypeScript in `src/`. Server: `server/`, Node's built-ins only (`node:sqlite`), Node 22.13 or later.
- `npm run build`, then `npm start`. Settings by environment: `PORT` (8795), `HOST` (127.0.0.1), `BLANK_DATA` (`./data`),
  `BLANK_DIST` (`./dist`), `BLANK_PREVIEW=1` for the preview (a demo account with made-up history, no Tidal sign-in),
  `BLANK_INSECURE_COOKIE=1` only for plain-http testing.
- Development: `npm run dev` with the server running (Vite proxies `/api` to `BLANK_SERVER`, default `http://localhost:8795`).
- PDFs are read and drawn in the browser with pdf.js (the legacy build: the modern one needs `Map.getOrInsertComputed`);
  its fonts, character maps and decoders are copied into `public/pdfjs/`.

Not built yet (see the design's order): sign in with Tidal, the Tidal timer, reading notes from Notes, sending cards to
GetFlashed. In the preview, notes and subjects are seeded and cards are kept in Blank's own database.
