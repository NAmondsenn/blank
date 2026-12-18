# Blank

Active recall for the study series (Tidal, Notes, GetFlashed): read something, it disappears, write down everything you
remember, tick what you got, go again. Design: vault `projects/blank/2026-12-13-blank-design.md`.

- Page: Vite, React and TypeScript in `src/`. Server: `server/`, Node's built-ins only (`node:sqlite`), Node 22.13 or later.
- `npm run build`, then `npm start` with the settings below. `npm test` runs the server's tests: they start the real server
  on free ports with temporary data, against a small fake Tidal (`test/testing/fake-tidal.mjs`) that answers as the real
  one does for Blank's key, so they need nothing else checked out. It also runs the page's pure helpers straight from
  TypeScript with Node's type stripping: `src/lib/sky.ts` (constellation lines, label placement, the camera, a star's
  words), `src/lib/tonight.ts` (Tonight's figures and lists), `src/lib/sitting.ts` (a sitting's marking, rounds,
  activity, the heal moment's words and the blank's plan) and `src/lib/api.ts` (how a failed call is worded). Those
  files keep to syntax that can simply be erased,
  and import each other with the `.ts` ending so Node can follow them.
- The API reads a request's body as JSON (`Content-Type: application/json`, otherwise 415), and it is always an object:
  null, a list or a bare value is a 400. An error answers `{ error }` in a sentence ending with a full stop, fit to show
  as it is ("Something went wrong." for a 500). The page shows nothing of a browser's own words: a call that never
  reached Blank says "Blank can't be reached. Check your connection and try again."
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
| `BLANK_FILES_LIMIT_BYTES` | How much one account may keep in uploaded files (PDFs and photos), in bytes. Default `1073741824` (1 GB). The admin has no limit. |
| `BLANK_SAMPLE_FILES_LIMIT_BYTES` | The same for each of the preview's sample accounts. Default `26214400` (25 MB). |
| `BLANK_MIN_FREE_BYTES` | Nobody but the admin uploads a file that would leave the disk holding the uploaded files (`files/` in `BLANK_DATA`) with less than this free, counting uploads still arriving, or saves any change while it has less than this free. Default `1073741824` (1 GB). |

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
- *Sign out* (`POST /api/logout`) ends this device's session only. Sign out everywhere is Tidal's. Its reply tells the
  browser to clear what it cached (`Clear-Site-Data: "cache"`), and the page removes every `blank:` key it kept in the
  browser (a sitting's answer drafts, kept per account and sitting).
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

## Subjects, exams and the timer

They are Tidal's, read and changed through the account's grant (`server/tidal-sync.mjs`; Tidal's side is
`GET /internal/study/blank`, `POST /internal/subjects/blank` and `/internal/timer` with `app=blank`). Sample accounts
never call Tidal.

- **Subjects and exams.** Blank keeps a read copy of each account's. It is read from Tidal on the account's first page after
  signing in, and then at most every five minutes while the account uses Blank. A page waits for a read that is due, but
  never more than about two seconds: when Tidal is slow or down, the stored copy answers. Subjects are matched by Tidal's
  id. A new one takes the sky's lowest free region; a renamed or recoloured one changes in place; one deleted in Tidal is
  marked gone and keeps its stars, but takes no new stars or sources (409 "That subject was removed in Tidal."); once it
  has no stars it gives its slot back and leaves the sky. A Tidal name that starts with a module code (`CSC2032
  Algorithms`) is split here into the code (`CSC2032`) and the rest (`Algorithms`); any other name is all code. Exams are
  replaced as a set; an exam on no subject, or on one Tidal no longer lists, has none. A read that failed is tried again
  after 30 seconds while nothing from Tidal is stored yet. What Tidal sends is checked like anything from a browser: a
  subject or exam that isn't right (a name over 200 characters, a colour that isn't `#rrggbb`, an unknown kind, a time
  that can't be one) is left out with a line in the log saying how many and why, never naming them, and the rest are kept.
- **Adding a subject.** `POST /api/subjects` takes `{ name }` (New topic's "Add a subject") and answers 200
  `{ subject }`, the subject as `GET /api/sources` lists it. A Tidal account's is made in Tidal
  (`POST /internal/subjects/blank`, which picks its colour) and kept in Blank's copy at once, split as a read splits it;
  Notes and GetFlashed get it at their next reconcile. A sample's is made in Blank only, in a colour of the seed's
  palette, up to 12 subjects (409 after that). A name the same as a subject's, ignoring case and spacing, gives that
  subject back. An empty name or one over 80 characters is refused (400); Tidal unreachable is 503 "Tidal can't be
  reached right now, so the subject wasn't added. Try again in a minute.", Tidal failing 502 and Tidal full 409, each
  with its sentence.
- **The timer.** A sitting can count in Tidal when it is a Tidal account's and its topic's subject is Tidal's (not a
  sample's, not deleted in Tidal). What the API says of it, `tidal`, is what Tidal said last:
  - `POST /api/sittings` takes `{ topicId, target }`, `target` being the go until target as an activity takes it (1 to
    100, or 0 or left out for none; null, true, "80", 2.5 or 101 is a 400 and starts nothing). It answers at once with
    `{ id, tidal }`: `'pending'` while Blank, in the background, asks Tidal
    where the timer is and starts it on the topic's subject with the topic's name, unless it already runs live there (a
    paused one is resumed by the start); `'off'` when the sitting can't count in Tidal. A start Tidal answers with 404
    (it no longer has the subject) makes the sitting `'off'`, and it is not tried again unless he opens the sitting
    again after leaving it (below); a read that finds the subject deleted in Tidal makes it `'off'` for good. A sitting
    owns the timer when its own start was answered with Blank's timer on that subject, and then it alone of the
    account's sittings does. A start Tidal never answered at all (a timeout, or the connection dropped once
    it was sent) may have been made, so the sitting owns the timer too, beside any other, and stays `'pending'`: its
    finish (the sweep's included) or its star's delete makes the guarded stop, at once if it has finished or gone by the
    time the call ends, and a start never made leaves no Blank timer to stop. A sitting that carried on a timer another
    sitting started takes it over at its finish, so its Done stops it, when no other sitting on the subject has been in
    use since it began: the owner is finished, deleted, or has sent nothing since (Back, then another star of the
    subject). While the PC is in use on the subject, the phone's Done leaves the timer to it. The mirror of that:
    the owner's Done, while another open sitting
    on the subject has been in use since the owner began and since someone was last at the owner (heard from no more
    than two minutes before that, as pages are heard from about once a minute), hands that sitting the timer instead of
    stopping it, and that sitting's Done stops it. So the phone's time still counts after the PC's Done, while a sitting
    left by Back before the owner began is never handed the timer, nor is one whose page said it was left (below).
  - `POST /api/sittings/:id/activity` takes `{ seconds, target }`, each optional: the page's clock in whole seconds
    (kept to 12 hours) and its go until target, a whole percentage from 1 to 100 or 0 for none. Anything else (null,
    true, "60", 2.5, 101) is a 400 and changes nothing. It answers `{ ok: true, tidal }`, `tidal` being `'pending'`
    (Tidal has not answered yet), `'counting'` (the timer runs on the sitting's subject, not paused) or `'off'`. The page
    sends one at once after the start, which waits for the start to settle, then at most one a minute: after any input,
    and all along while the read step or paper writing is on screen, touched or not, for up to 3 hours after the step
    began or the last touch (past that a page left open goes quiet, so it can't vouch for him forever). It keeps the
    screen on meanwhile where the browser can. As the page is hidden it sends the one this minute owes at once (fetch's
    keepalive, as JSON). As the sitting page is left inside the app (Back, a link, any other page) it sends one with
    `leaving: true` (keepalive too), unless the sitting's finish has gone through or is under way (after a finish that
    failed the sitting is still open, so it is sent); never as it is hidden or closed, so a phone locked for paper
    writing is still in use. The leave keeps the clock and target as any activity does and asks Tidal nothing. Until the
    sitting is heard from again (any activity or round, from any page) it is not in use for Tidal's timer: it is never
    handed the timer, nor keeps another sitting from taking it over. A page that has just opened the sitting by one of
    the app's own links or buttons says `opened: true` on its pings until one is answered (a reload or the like never
    does: *Sittings left open*, below). The first of those after a leave ("Carry on") settles the sitting
    again at once, as a new start would, so it counts again if the timer was stopped meanwhile; a ping from another page
    still open on the sitting only clears the leave, so it never starts a timer he has stopped, paused or moved to
    another app meanwhile. `leaving` and `opened` are each true or false; anything else is a 400. A round
    saved (`POST /api/sittings/:id/rounds`) carries the clock as `seconds` too, checked the same way and kept as an
    activity keeps it. At most once a minute Blank then
    asks Tidal: while `'counting'` it passes the activity on, which keeps Tidal's idle clock going;
    while `'off'` it only looks at the timer, so another subject's or app's timer is never kept going or woken by it;
    while `'pending'` it tries the start again. Each answer keeps `tidal` up to date: a timer paused by hand in Tidal
    reads `'off'` until it runs again, and one moved to another subject or app makes the sitting `'off'` and no longer
    its to stop.
  - `POST /api/sittings/:id/end` takes `{ seconds }`, the page's clock at the finish, checked as an activity's (a bad or
    missing one is a 400 and finishes nothing; the page takes a 400 as final and doesn't try again). Its answer adds
    `tidal: 'counted' | 'off'`: counted when the sitting was last counting, off while
    Tidal had not answered. It never waits for Tidal: behind the answer comes the guarded stop, when the sitting owns the
    timer. Tidal's `stop` stops whatever timer runs, so Blank reads the timer first and stops it only while it is Blank's
    own on the sitting's subject, running or paused; one replaced in Tidal meanwhile (his own, another app's, another
    subject's) is left running and the sitting gives it up. Nor does the finish wait for a start still settling, which
    starts nothing once the sitting has finished and stops a timer it started too late itself. Finishing again gives the
    same answer and changes nothing, but tries a stop owed on its subject again. A stop that failed is owed on the
    account's subject, kept apart from the sitting: the hourly sweep tries it again (the guarded stop, or the timer
    handed to a sitting on the subject heard from since the stop became owed) for a day, then gives it up.
  - `DELETE /api/topics/:id` takes the star's sittings with it, so first it makes the guarded stop for any of them that
    owns the timer (an open one that counted takes it over first, as a finish would; the star's own sittings never
    count as in use). The delete waits for that, each call to Tidal within two seconds, and goes ahead whatever Tidal
    says: a stop that fails is owed, as at a finish, and outlives the star. It does not wait for a sitting's start still
    out to Tidal: when that answer lands, unless an open sitting on the subject already has the timer, the timer it
    began is handed to a sitting on the subject heard from since the gone one began and in the two minutes before the
    answer landed, or else stopped (owed, as at a finish, if that fails).
  - `GET /api/home`'s `week.inTidal` says whether this week's finished sittings with some time were counted in Tidal:
    `'all'`, `'some'` or `'none'` of them, from each sitting's `tidal` at its finish. A sitting still open has no say
    (its `tidal` is Tidal's live word, not how it will finish). A sample account's is `null`, and its figure says nothing about Tidal.
  A call that fails keeps what Tidal said last, is logged, and never stops a sitting. Only Tidal saying the grant has
  ended signs the account out, and a sitting started or finished meanwhile is still saved and answered.
- **Sittings left open** (`server/sittings.mjs`). The page's clock counts from start to stop and never stops itself, so a
  sitting goes on until it is finished. Each activity keeps the page's clock and target and when someone was last at the
  sitting (its start counts too, and each round saved, with its clock). `GET /api/topics/:id` adds `open`: the topic's open sitting
  someone was at within the last 12 hours, with its rounds so far (each with its marks by point, not its attempt), its
  clock (`elapsed`, seconds), target and `tidal`, or null; the page carries that sitting on instead of starting another.
  Only the app's own links and buttons to a sitting's address (`/sit/:topic`) start a sitting, or mark its pings
  `opened`: a reload, a tab the browser restores, a typed or bookmarked address, Back or Forward, or the full page load
  of "Sign in again" carries an open sitting on unmarked, and with none open puts the topic page (`/topic/:topic`) in its
  place, whose button starts one. So a finished sitting's page, reloaded or gone back to, never starts Tidal's timer. The
  app's own way there leaves a one-time mark in the history entry's state, which the sitting page takes out as it opens
  (`src/lib/router.ts`).
  `GET /api/home` adds `open: { topicId, name }`, the sitting to carry on, for Tonight. Once an hour (the first a minute
  after the start) a sweep finishes every sitting with no activity for 12 hours, oldest first, at its last activity and
  with the clock kept then, as "I'd stopped" would, and makes the guarded stop if the sitting owns the timer (owed, as at
  a finish, if it fails); it is then counted or not in Tidal by what Tidal said last, as a finish from the page is. A sitting someone came back to
  while the sweep was busy with others stays open.

## Visitors and files

- **The front page's sky** (`GET /api/preview`, no sign-in): a made-up sky, never any account's (not the admin's, not
  anyone's), in the preview and live alike. It is the sample's sky (`server/seed.mjs`: 28 topics in three subjects across
  every stage), seeded afresh into a database in memory, with how many stars are in each stage, the stars healed, the
  minutes and the sittings this week. Since none of it is real, its names show. Nothing that makes it is handed the
  server's database. It is worked out at most once a minute and may be cached by anyone for that minute
  (`Cache-Control: public, max-age=60`).
- **Room for files.** Each account's uploads add up to at most `BLANK_FILES_LIMIT_BYTES` (a sample's to
  `BLANK_SAMPLE_FILES_LIMIT_BYTES`, the admin's to anything), its uploads still arriving included; past that an upload is
  refused (507) before any of it is written, with how to make room. Nobody but the admin adds a file that would leave the
  disk the files go to with less than `BLANK_MIN_FREE_BYTES` free, counting everyone's uploads still arriving. A sample's
  rows (its sources, stars, sittings, rounds and cards: what is written into them, and 100 bytes for each row besides)
  count against its limit together with its files, so a sample that is full is told "There isn't room for this in the
  sample's 25 MB. Remove a topic or a PDF to make room." whatever it was adding, a sitting included.
- **Room for everything else** (ruling R30). Nobody but the admin saves any change (every POST, PUT or PATCH under
  `/api` but signing out and uploads, which have their own check) while the disk has less than `BLANK_MIN_FREE_BYTES`
  free: 507, "The server is short of space, so changes can't be saved right now.". Each account keeps at most 1,000
  stars and 500 sources (PDFs, notes and templates) (a sample 100 and 50, and 200 cards kept here), and a sitting has at most
  200 rounds; a sample also keeps at most 1,000 sittings and 5,000 rounds (ruling R35), and a start refused makes
  nothing; past one, 507 with a sentence saying what to remove. A star has at most 2,000 points and a send at most
  200 cards (400, each with its sentence); the page stops at both before it sends. A note (`POST /api/sources` with
  `kind: 'note'`) holds at most 2,000 lines, each a heading, a paragraph or a point of up to 4,000 characters, or a
  picture (`{ type: 'image', src, caption? }`, `src` a `data:image/(png|jpeg|gif|webp);base64,` address or one of the
  account's own kept pictures, `/api/files/<name>`, the caption up to
  300 characters, at most 40 a note), and nothing else (any other field is dropped): past any, 400 "A note can hold up to
  2,000 lines.", "A line in a note can be up to 4,000 characters.", "A picture's caption can be up to 300 characters." or
  "A note can hold up to 40 pictures.", and a line of any other shape (a picture from anywhere else included) "That note
  could not be read.". A picture is never kept in the note: its bytes must be a picture of the type the address says
  (else "That note could not be read."), are written to a file named by the account and the bytes' hash
  (`<account>-<24 hex>.<ext>`, the same picture one file), and the note keeps `/api/files/<name>`. A sample's pictures
  count against its room as its files. A star's points name the same file, so a topic shows its picture whatever later
  happens to the note; a picture file goes once no note or star names it. A star's point count and a source's
  item count are kept in their rows (`point_count`, `item_count`, filled in for older rows at start), so lists never read
  whole contents.
- **Uploads.** A PDF must start `%PDF-` and a photo with a JPEG's first bytes, or it is refused (415, "That file isn't a
  PDF." or "That photo isn't a JPEG."). Each is written to a `.part` file and renamed once whole, so a file named in a
  row is always complete. An hourly sweep removes uploaded files no row names (and `.part` files left behind) once they
  are a day old.
- **Serving.** Files are streamed; one that is gone gives 404 and a reader who leaves part-way leaves nothing open. A
  photo of his pages is never cached (`no-store`); a PDF is (`private`, a year). The page's own files come only from the
  build folder: an address that can't be decoded or holds a NUL is 400, "That address could not be read.", one that
  reaches outside the folder is 404, and an `/api` address never gets the page (404 JSON). Every reply carries the
  content security policy, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin` and
  `X-Frame-Options: DENY`, and over HTTPS `Strict-Transport-Security` (a year).
- **Removing files.** `DELETE /api/topics/:id` removes a star with its sittings and rounds, and its rounds' photos and
  its points' pictures once nothing else of the account names them. `DELETE /api/sources/:id` removes a source no star
  is made from (otherwise 409, "This PDF is used by 2 topics." or, for a note, its topics named: "This note is used by 2
  topics: D-Day and Stalingrad. Delete those topics first to remove the note."), and its PDF or pictures once nothing
  else names them. Both act on the account's own rows only.
- **A note in use keeps what its topics were made from** (fix round, 18 December). Changing a note's content (`PUT` with
  `content`, or a refresh from Notes) while a star is made from it keeps the old row, marked `retired`, for those stars,
  and the change becomes a new row with a new id (the answer gives it). A retired row is never listed and can't be
  changed, removed or made into a new topic (404); it goes, with any file only it names, when the last star made from it
  does. A note no star uses changes in place. Key facts read only listed notes.

**Notes.** New topic's first choice is his notes (his look, 17 December): he writes one in Blank, a title and a page
with one point per line, a line starting with `#` a heading (not a point, but what a round with hints shows), and it is
kept under the subject as a note source; or he picks one he wrote. Either is then used as any note is: the whole note or
the sections he picks. Templates are no longer offered; stars already made from one keep working.

A note written in Blank can be edited (New topic opens the note writer with its lines, saved with
`PUT /api/sources/:id`) and removed (after asking, `DELETE /api/sources/:id`). Edit is offered only when the writer keeps
the note as it is (headings one to three and top-level points, no key facts or pictures); otherwise the row says "This
note can't be edited here: it has key facts, pictures or longer paragraphs the note writer can't keep.".

**Notes and cards through Tidal** (the notes and cards design, 18 December). Blank never calls Notes or GetFlashed: it
asks Tidal with the account's grant, and Tidal asks the app (`GET /internal/notes/list`, `GET /internal/notes/item?id=`,
`POST /internal/cards`). A sample account never asks Tidal.

- `GET /api/notes` lists the account's notes in Notes, newest first, each `{ id, title, notebook, updatedAt, headings,
  subjectId }` (`subjectId` is Blank's number for the subject Tidal links the notebook to, or null). `GET /api/notes/:id`
  gives one, `{ note: { id, title, updatedAt, blocks, subjectId } }`, its blocks as Blank keeps them (a picture Blank
  can't show, or a block of another shape, is left out). A sample account: 404 "Sign in with Tidal to use your notes from
  Notes.". A note not in Notes: 404 "That note isn't in Notes any more. It may have been deleted or moved to the bin.".
  Tidal's own sentence is passed on for Notes not linked (503) or not answering (502); Tidal out of reach is 502 "Tidal
  can't be reached right now. Try again in a minute.".
- `POST /api/notes/:id/copy` `{ subjectId }` keeps a copy of the note in the subject as a note source, read from Notes by
  the server (never sent by the page), with `content.origin = { app: 'notes', id, updatedAt }`; listed sources say
  `origin: 'notes'`. A subject keeps one copy of each note: unchanged, it is given back (200); changed in Notes, it is
  refreshed (200, a new id when a star uses it); none yet, a copy is made (201). Pictures Notes sends are kept as files
  (above); one that isn't a picture is left out. New topic's "From Notes" makes its topic from this copy.
  `GET /api/notes` and `GET /api/notes/:id` read the account's subjects from Tidal first when due, so a subject newly
  linked shows. The notes list may be up to 8 MB (other Tidal replies 2 MB).
- `POST /api/sources/:id/refresh` reads a copied note from Notes again: its title and blocks become what Notes holds now
  and its origin takes the new `updatedAt`. A copy can't be edited here (`PUT` with `content`: 409 "A note from Notes
  can't be edited in Blank. Refresh it from Notes instead."); it can be removed like any source.
- `POST /api/cards` from a Tidal account sends the cards to the deck Tidal links to the subject, up to 50 and about
  900 kB a call (GetFlashed takes 1 MB), and answers `{ sent, deck }`; nothing is kept in Blank. It reads the subjects
  from Tidal first when due. No deck: 409 "This subject has no GetFlashed deck yet. Open GetFlashed once so Tidal can
  make one, then send again."; the subject removed in Tidal: 404 (or 409 once Blank knows) "That subject was removed in
  Tidal."; GetFlashed out of reach: 502 "GetFlashed could not be reached. Try again in a minute."; a later call failing,
  whatever the reason, says how many went first ("50 of the 70 cards reached GetFlashed before it stopped. ...") and
  adds `sent`. The page then unticks those it sent first, so sending again sends only the rest, and when GetFlashed was
  out of reach says to look in the deck first (a call that timed out may still have added its cards). The sample keeps
  its cards in Blank's own database, up to 200.
- Cards a Tidal account kept in Blank before cards went through Tidal are not lost: `GET /api/home` gives
  `cardsWaiting` (those of subjects not removed; 0 for a sample) and Tonight offers "Send them".
  `POST /api/cards/waiting` sends them subject by subject in the same calls, removing each from Blank only once it is in
  GetFlashed, and answers `{ sent, left }`; a failure says how many went and adds `{ sent, left }`. One send at a time an
  account (409 "Those cards are being sent already."); a sample: 409 "The sample keeps its cards in Blank.". Nothing is
  moved at deploy.
- The deep link `/new?notes=<id>&heading=<text>` (Notes' "Test me on this") opens New topic on "From Notes" with that
  note chosen and, when the heading matches one, that section picked; the subject is the one Tidal links the note to,
  else he picks one. Someone not signed in signs in first and comes back to the link.
