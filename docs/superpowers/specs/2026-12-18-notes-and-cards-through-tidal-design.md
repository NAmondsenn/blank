# Notes and cards through Tidal

Date: 18 December 2026. Asked for: "do these" (the five items left after Blank went live), and "through tidal" for how Blank
reaches Notes and GetFlashed.

## Why

Blank tests you on what you wrote. Today you can only test on a PDF, a template or a note written in Blank. He wants:

1. to pull a note from Notes into Blank, and a "Test me on this" button in Notes that opens Blank on that note (or one heading
   of it);
2. the points he missed in a sitting to land in GetFlashed as cards, in the deck for that subject;
3. to edit and remove a note written in Blank.

## The rule that shapes it

Notes and GetFlashed never depend on each other or on Blank. The only dependency any app has is on Tidal (his rule of 17 Dec).
So Blank never calls Notes or GetFlashed: it asks Tidal, and Tidal asks the app. Tidal already knows which notebook and which
deck go with each subject (`links.notes`, `links.flashcards` in study.mjs).

## Approaches considered

- **Tidal relays on demand (chosen).** Blank asks Tidal; Tidal calls a loopback-only internal route on Notes or GetFlashed and
  passes the answer back. Nothing is copied or stored twice; a note is always current. Costs: Tidal makes its first outbound
  calls to the apps, and Notes and GetFlashed gain their first inbound internal routes.
- **Mailbox in Tidal.** Notes pushes note copies to Tidal and GetFlashed polls Tidal for cards. No inbound routes on the apps,
  but Tidal stores whole notes (pictures too), copies go stale, and cards arrive only when GetFlashed next polls. Rejected.
- **Blank calls the apps directly.** Simplest, but breaks his rule. Rejected.

## Contracts

All the study apps run on CT 105 on 127.0.0.1. Every new internal route refuses any request carrying `cf-connecting-ip`
(403), as Tidal's `/internal` already does.

### Tidal settings (server/config.mjs)

- `TIDAL_NOTES_INTERNAL_URL` (live: `http://127.0.0.1:8787`), `TIDAL_FLASHCARDS_INTERNAL_URL` (live: `http://127.0.0.1:3005`).
  Optional, trailing slashes dropped, like the other addresses. Not set: the matching relay answers 503
  `{ error: 'Notes is not linked to Tidal on this server.' }` (or GetFlashed).

### Tidal to an app

Tidal calls `<internal url>/internal/tidal/...` with `Authorization: Bearer <that app's own key>` (the same
`TIDAL_NOTES_KEY` / `TIDAL_FLASHCARDS_KEY` the app uses to call Tidal, so no new secret) and `X-Tidal-Account: <account id>`.
The app compares the bearer with its own `TIDAL_APP_KEY`, timing-safe; wrong or missing key 401; app key not set 503.
Tidal's calls time out after 8 seconds; a timeout or refused connection is 502 `{ error: 'Notes could not be reached.' }`.

### Tidal relay routes (for Blank only)

Under `/internal`, with Blank's key and grant (`checkGrant`), like `/study/blank`. Any other app's key: 403.

- `GET /internal/notes/list` → Notes `GET /internal/tidal/notes` →
  `{ notes: [{ id, title, notebookId, notebook, updatedAt, headings: [{ level, text }], subjectId }] }`.
  Tidal adds `subjectId` by reversing `links.notes` (notebook id to subject id; null when the notebook has no subject).
- `GET /internal/notes/item?id=<noteId>` → Notes `GET /internal/tidal/notes/<noteId>` →
  `{ note: { id, title, notebookId, updatedAt, blocks, subjectId } }`. Unknown or trashed note: 404 passed through.
- `POST /internal/cards { subjectId, cards: [{ front, back }] }` → deck = `links.flashcards[subjectId]`. No deck linked: 409
  `{ error: 'This subject has no GetFlashed deck yet.', code: 'no_deck' }`. Otherwise GetFlashed
  `POST /internal/tidal/cards { deckId, cards }` → `{ added }`. At most 50 cards a call, front up to 1000 characters, back up to
  4000 (Blank's own limits).
- `GET /internal/timer?app=notes` (existing) also returns `blankUrl` (Tidal's `apps.blank.url`, the public address) when Blank
  is set up, else nothing new. Notes uses it for "Test me on this".

### Notes inbound (account = Tidal account id; Notes stores data under `accounts/<tidal account id>`)

- `GET /internal/tidal/notes` → every note not in the bin, in a notebook not in the bin, outside the "Templates" notebook:
  `{ notes: [{ id, title, notebookId (top-level notebook), notebook (its name), updatedAt, headings }] }`, newest first, at most
  2000. Headings are the note's headings in order, level and plain text.
- `GET /internal/tidal/notes/:id` → `{ note: { id, title, notebookId, updatedAt, blocks } }`, 404 when missing or trashed.
  An account Notes has never seen: `{ notes: [] }` / 404.

Blocks are Blank's note blocks:
`{ type: 'heading', level, text }`, `{ type: 'para', text, keyFact? }`, `{ type: 'bullet', text, depth, keyFact? }`,
`{ type: 'image', src, caption?, keyFact? }`.
- Tiptap headings become headings; paragraphs, blockquotes and code blocks become paras; list items (bullet, ordered, task)
  become bullets with their nesting depth (0 to 6); tables become one para per row with cells joined by " | ".
- A text node with the `keyFact` mark makes its block `keyFact: true`. An image with the `keyFact` attribute is `keyFact: true`.
- `asset:<hash>` images become `data:<type>;base64,...` from Notes' asset store; at most 40 images and 12 MB of pictures a note,
  the rest dropped. External image URLs are dropped.
- A note still held as an HTML string (fresh import) is converted the same way from its HTML (headings, p, li, img, strong
  marks are not key facts). Empty blocks are dropped. Text is plain (marks stripped), lines over 4000 characters are cut.

### GetFlashed inbound

- `POST /internal/tidal/cards { deckId, cards }` with `X-Tidal-Account` → the user whose `tidal_account_id` is that account;
  none 404. The deck must be that user's, top-level or not, not deleted; else 404. Cards are made the way the page makes a basic
  card (`createNote` with the basic template), front and back as plain text. 1 to 50 cards; `{ added }`.

### Blank

- `server/tidal-client.mjs` gains `notesList(grant)`, `noteItem(grant, id)`, `sendCards(grant, subjectId, cards)`.
- `GET /api/notes` and `GET /api/notes/:id` relay to Tidal for a Tidal account (sample accounts: 404 "Sign in with Tidal to use
  your notes from Notes.").
- New topic: a fourth kind, "From Notes". Lists your notes (those whose `subjectId` matches the topic's subject first, then the
  rest under "Other notes"), then the existing section picker on the chosen note. Making the topic stores a copy as a note source
  with `content.origin = { app: 'notes', id, updatedAt }`. The note picker opens with the heading chosen when one is named.
- Deep link `/new?notes=<noteId>&heading=<text>`: signs in if needed, opens New topic on "From Notes" with that note chosen and,
  when `heading` matches one, that section picked. The subject is the one Tidal names for the note; when it has none, the person
  picks one.
- Note validator accepts `image` blocks (`src` must be a `data:image/(png|jpeg|gif|webp);base64,` URL, at most 40 a note, the
  note's storage counted against the account as today) with `caption` up to 300 characters.
- `/api/cards`: a Tidal account sends through Tidal; `no_deck` becomes 409 "This subject has no GetFlashed deck yet. Open
  GetFlashed once so Tidal can make one, then send again." Unreachable 502 "GetFlashed could not be reached. Try again in a
  minute." The sample account keeps today's local insert. The page shows the message from the server.
- Written notes: a note source made in Blank can be edited (opens the existing note writer with its lines) and removed (with a
  confirm), using the existing `PUT` / `DELETE /api/sources/:id`. A note from Notes can be removed and refreshed from Notes, not
  edited in Blank.

### Notes page

"Test me on this" appears only when Tidal gave a `blankUrl`. It sits in the note's "Note options" menu (whole note) and as a
small button beside each heading in the outline (that heading). It opens `<blankUrl>/new?notes=<id>&heading=<text>` in a new
tab. Nothing else in Notes changes.

## Non-goals

- No writing back to Notes from Blank. No sync of a note after it was copied, beyond "Refresh from Notes".
- GetFlashed never learns about Blank beyond receiving cards; Notes never learns about Blank beyond `blankUrl`.
- No new service, no new port, no new secret.

## Left to the builder

File layout inside each app, the converter's code, the page's look within each app's existing style (British spelling, no em
dashes, plain words).

## Deploy (with his OK)

Order: GetFlashed, Notes, Tidal (with the two new settings in /etc/tidal.env, backed up first), Blank. Restarts need his go.
