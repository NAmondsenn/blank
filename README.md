# Blank

Active recall for the study series (Tidal, Notes, GetFlashed): read something, it disappears, write down everything you
remember, tick what you got, go again. Design: vault `projects/blank/2026-12-13-blank-design.md`.

- Page: Vite, React and TypeScript in `src/`. Server: `server/`, Node's built-ins only (`node:sqlite`), Node 22.13 or later.
- `npm run build`, then `npm start` with the settings below. `npm test` runs the server's tests: they start the real server
  on free ports with temporary data, against a small fake Tidal (`test/testing/fake-tidal.mjs`) that answers as the real
  one does for Blank's key, so they need nothing else checked out.
- Development: `npm run dev` with the server running. Vite passes `/api` and `/auth` to `BLANK_SERVER` (default
  `http://localhost:8795`) keeping the page's own Host, so the server's same-origin check passes as it does live. To sign
  in through Tidal under the dev server, Tidal's `TIDAL_BLANK_URL` has to be the dev server's address.
- PDFs are read and drawn in the browser with pdf.js (the legacy build: the modern one needs `Map.getOrInsertComputed`);
  its fonts, character maps and decoders are copied into `public/pdfjs/`.

## Settings

All of them are environment variables. A wrong one stops the server at start with one line saying which and why, and exit
status 78, which a service unit can be told not to retry (`RestartPreventExitStatus=78`).

| Setting | What it is |
| --- | --- |
| `TIDAL_ADMIN_ACCOUNT_ID` | The admin's Tidal account id, a lowercase UUID. Required: the server refuses to start without it. The admin is the account whose data is never removed, even if Tidal lists it as deleted. |
| `TIDAL_URL` | Tidal's address as this server reaches it, for example `http://127.0.0.1:8790`. Server-to-server calls only. |
| `TIDAL_PUBLIC_URL` | Tidal's public address, where the browser is sent to sign in, for example `https://tidal.amondsen.uk`. Also the page's *Open Tidal* link. |
| `TIDAL_APP_KEY` | The key Tidal gave Blank (Tidal's `TIDAL_BLANK_KEY`), at least 32 characters. Keep it out of the repo and of anything logged. |
| `BLANK_DATA` | Where the database (`blank.db`), the uploaded files (`files/`) and `flow-key` (the key that signs the sign-in cookie, made at first start) are kept. Default: `data` in the repo. Keep it backed up; the database and `flow-key` are for the server's user only. |
| `BLANK_DIST` | The built page to serve. Default: `dist` in the repo. |
| `PORT`, `HOST` | Where the server listens. Default `8795` on `127.0.0.1`. |
| `BLANK_PREVIEW` | `1` for the preview: the front page offers *Look around with sample data*. Leave it out (or `0`) live. |

Without `TIDAL_URL`, `TIDAL_PUBLIC_URL` and `TIDAL_APP_KEY` the server still starts, says so in the log, and nobody can sign
in. Tidal must know Blank too: its own `TIDAL_BLANK_URL` (Blank's public address) and `TIDAL_BLANK_KEY` are the other half.
`BLANK_INSECURE_COOKIE` is gone: cookies are `Secure` whenever the request came over HTTPS (the tunnel says so), so it does
nothing now and the log says so if it is still set.

## Signing in

There is no password in Blank: it signs in through Tidal, as Notes and GetFlashed do (the accounts design,
`~/work/accounts/tidal/docs/superpowers/specs/2026-12-15-study-accounts-design.md`, section 13, with `app=blank`).

- The front page's sign-in card offers *Sign in with Tidal*, *Continue with Google* (when `GET /api/auth-options` says Tidal
  offers it) and *Create a Tidal account*. Each goes to `/auth/start?via=password|google|signup`, which keeps a random
  state and a PKCE verifier in a signed cookie (the flow cookie, 10 minutes) and sends the browser to Tidal's
  `/connect?app=blank`. Tidal checks who you are and sends the browser back to `/auth/callback` with a one-time code; the
  server checks the state, swaps the code for the account and a grant over `TIDAL_URL` (its key and the verifier), and
  starts a session. Any failure lands on `/?signin=failed`, or `/?signin=unreachable` when Tidal can't be reached; the
  reason goes to the log, never the code, the state, the grant or a session.
- The session is a cookie (90 days, renewed once a day as you use it) that scripts on the page can't read, host-only and
  `SameSite=Lax`. The database keeps only a SHA-256 of it, and an account's newest 50 sessions. Signing in again, as
  anyone, ends the session the browser had.
- The cookies' names depend on how the request came. Over HTTPS (the tunnel) they are `__Host-blank_session` and
  `__Host-blank_flow`, both `Secure` with `Path=/` and no `Domain`. Browsers keep a cookie with a `__Host-` name only when
  this host sets it so, and Blank reads a cookie only under exactly the name it set, made of the characters a cookie name
  may have (around it only spaces and tabs are dropped). Over HTTPS the plain names are never read. So a cookie set from
  another `amondsen.uk` subdomain, under a plain name or under a lookalike one such as `__Host-blank_session` behind an
  invisible character, is not taken for Blank's session or sign-in. One case rests on the browser alone: a cookie with no
  name whose value starts with `__Host-` (say `__Host-blank_session=...`) would reach Blank looking exactly like the real
  one, so it relies on browsers refusing such cookies, as RFC 6265bis has them do (checked in Chromium only). Over plain
  HTTP (the LAN preview, development) the names are `blank_session` (`Path=/`) and `blank_flow` (`Path=/auth`), and that
  protection does not apply: anything served from the same host name, on any port, can set cookies under those names.
  Changing between the two means signing in again.
- Accounts are Tidal's. A new Tidal account waits for the admin's approval: until then `/api/me` names it (status
  `pending`) and every other route answers 403. Blank asks Tidal about an account at most once a minute while it is used
  (`/api/me` waits up to 5 seconds for that answer). Only Tidal saying the account's access has ended (revoked, declined or
  deleted) signs it out, on every device; Tidal being down, slow or answering oddly signs nobody out, and new sign-ins say
  Tidal can't be reached. Whether an account is the admin is `TIDAL_ADMIN_ACCOUNT_ID`, never Tidal's word.
- *Sign out* (`POST /api/logout`) ends this device's session only. Sign out everywhere is Tidal's.
- Sign-in starts are limited to 30 per visitor in 15 minutes: behind the tunnel the visitor's address (the header that
  carries it is believed only from this machine), an IPv6 address counted by its /64. Every change (`POST`, `PUT`,
  `PATCH`, `DELETE`) must come from Blank's own page: another `Origin`, or `Sec-Fetch-Site` other than `same-origin`, is
  refused.
- **Deleted accounts.** Once an hour (the first a minute after the start) the server asks Tidal for the accounts it has
  deleted. Such an account is signed out at once, and seven days after Tidal deleted it its rows and uploaded files are
  removed, so a mistake can still be put right from the backups in that week. Nothing else deletes a Tidal account's data.
  An entry whose time can't be right (before 2026, which is what a count of seconds looks like, or more than a day ahead)
  is skipped, and logged once while the server runs if the account has signed in here.
- **The sample** (preview only): *Look around with sample data* (`POST /api/preview/sample`) makes a new sample account
  each time, with a made-up sky, and signs the browser in to it. It never calls Tidal. A sample account and its files are
  removed a day after it was made. At most 500 exist at once, at most 60 are made in an hour across everyone, and each
  visitor can make 5 in 15 minutes (an IPv6 visitor counted by their /56, the usual size of a home line). Its id on `/api/me` is `sample-<number>`, so the page can tell it from a Tidal account. Without
  `BLANK_PREVIEW=1` the route is 404 and sample sessions do not work.
- The first preview's accounts (by username, from before Sign in with Tidal) are kept as they were but have no way in, and
  their sessions were dropped when the database was first opened by this version.

Not built yet (see the design's order): subjects, exams and the timer from Tidal (they come through the grant; today only
the sample has subjects), reading notes from Notes, sending cards to GetFlashed. In the preview, notes and subjects are
seeded and cards are kept in Blank's own database.
