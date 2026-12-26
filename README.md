# Blank

Blank is a self-hosted site for active recall by blurting: you read your notes, they disappear, and you write down everything you remember, typed or on paper, then tick off what you got and go again until you reach a target. Every topic is a star. Testing it sets its light by how much you remembered, and the light fades day by day until the next test, so a star left too long cools, swells into a red giant and goes supernova. Each subject is a constellation in the sky. Blank is one of four study apps around [Tidal](https://github.com/NAmondsenn/tidal) and depends on Tidal alone: people sign in through it, the subjects and exams are Tidal's, each sitting runs Tidal's study timer, and Tidal passes Blank notes from [Notes](https://github.com/NAmondsenn/notes) and passes its cards on to [GetFlashed](https://github.com/NAmondsenn/getflashed). The page is React and TypeScript, built with Vite; the server is a single Node process with no dependencies, and keeps everything in one SQLite database through Node's own `node:sqlite`.

**Version 1.0.0.** See [CHANGELOG.md](CHANGELOG.md) and the [release notes](docs/release-notes/v1.0.0.md).

## Highlights

- **Read, blank, write, mark.** A sitting shows the material, blanks it out, asks for everything you remember, typed or on paper with a photo of the page, and then has you mark each point as got or missed, round after round, until a target score. Once a topic has been tested, its next sitting starts from memory.
- **Every topic a star.** A sitting sets the star's life by its best full round, and the life falls a little each day. How long a full star lasts grows with every sitting that starts well, from 8 days up to 180, and its stage, from Shining to Supernova, says what to revise next.
- **A sky to work from.** Tonight names the stars that need you, with the next exam, how much of the sky is still bright, this week's revising and the stars healed; the Sky shows each subject as a constellation, to pan and zoom.
- **Topics from what you already have.** Notes written in Blank, notes from Notes, lecture slides as PDFs read in the browser, or a subject's key facts, each split into points to recall.
- **Cards from what you missed.** With an AI key in Tidal, the points still missed become questions and answers for GetFlashed, to check and edit before they go; without one, they become your own lines to finish.
- **Built around Tidal.** Sign-in through Tidal, its subjects and exams, its study timer counting each sitting, notes from Notes and cards to GetFlashed, all through Tidal.
- **Look around first.** Signed-out visitors see a made-up sky, and, when the server allows it, can open a sample account of their own for a day.
- **Small and self-contained.** A server with no dependencies, one SQLite file and a folder of uploads, a Content Security Policy on every reply, and limits on what any one account can ask of it.

## Contents

- [Features](#features)
- [Architecture](#architecture)
- [Getting started](#getting-started)
- [Deployment](#deployment)
- [Testing](#testing)
- [Project structure](#project-structure)
- [API overview](#api-overview)
- [Security and privacy](#security-and-privacy)
- [Versioning](#versioning)
- [Licence](#licence)

## Features

The page has four parts, Tonight, Sky, Topics and New topic, in the header on wider screens and in a tab bar at the bottom on phones. A sitting has the page to itself. Every account has its own subjects, topics and sittings, kept apart from everyone else's on the server and in the browser.

### Sittings

A sitting is one go at a topic: as many rounds as you like, each written and marked, with the material to read before any of them.

- **Starting one.** The button on a star (Light it, Test it, Heal it or Reignite it) starts a sitting, as does the one on Tonight. A new sitting starts only from Blank's own links and buttons: a reload, a typed or bookmarked address, or Back and Forward carry on a sitting left open and otherwise open the topic's page, so nothing starts Tidal's timer by accident.
- **Read first, or from memory.** A topic not lit yet opens on its material, to read and then blank. One tested before opens on the blank page, so its first round shows what you still remember. *Read it first* is there until something is written; the sitting then lights the star all the same, but the star doesn't last any longer for it.
- **Carrying on.** A sitting left open can be carried on for 12 hours after its last activity, from Tonight (*Carry on* and the topic's name) or the topic's page, and a reload brings back the round under way with what had been typed. After 12 hours with no activity the server finishes it, at its last activity. A round left half done then isn't lost: it stays in the browser, for up to two weeks, and opens where it was when the topic is next started there (*Start afresh instead* lets it go).
- **Read.** The material as it was written, with slides at full width. Below it: *Go until*, a target for the sitting (Off, or a full round at 70, 80, 90 or 100%); *Hints*, for a round with the topic's headings in view, when it has any; a *Reading timer* (Off, 2, 5, 10 or 15 minutes); and *Blank it*.
- **Blank.** Every word on screen drifts up and fades, the top of the screen first, all gone in about 1.4 seconds. With the system's setting for less motion it is a plain fade.
- **Write.** *Type it*: everything you remember, in any order, saved in the browser as you type, so a reload keeps it. *On paper*: a clock that counts up, a countdown if wanted (Off, 5, 10, 15 or 20 minutes), and an optional photo of the page to mark against, scaled to at most 2000 pixels on its longer side and saved as a JPEG.
- **Mark.** Each point is a star to tap: lit when you got it, dim when you missed it, and a whole slide or picture can be half lit. On a keyboard, the arrows move, Space or G lights, M dims and P half lights; Shift with a click or with Space marks a run. *Score this round* saves it.
- **Result.** The round's score, rounded down, and how far the sitting is from its *Go until* target. *Go again*, *Go again with hints*, *Go again on the N missed* (only the points missed so far), *Look at it again first*, to read before the next round, and *Go until*; *Finish* ends the sitting, and takes the lead once the target is reached.
- **What counts.** Only full rounds, which test every point, count towards the star. Rounds with hints and rounds on the missed points are practice.
- **Finishing.** *Finish* shows what the sitting did to the star: it heals, takes its first light, steadies or brightens. Then the rounds, the sitting's minutes (with whether Tidal counted them), the star to do next, if one needs you or an exam is near, and *Back home*.
- **Cards for GetFlashed.** After a round, or once the sitting is finished, *Turn N missed points into GetFlashed cards* drafts cards from the points still missed, up to 200 at once. With an AI key in Tidal, AI writes them: a question that makes sense by itself and its short answer, with points that belong together in one card. With no key, or when the AI can't, each card is the start of one of your own lines, to finish. Any card can be edited or left out, and nothing goes to the subject's deck in GetFlashed until *Send*.
- **Still revising?** After 25 minutes with nothing happening on the page, outside reading and writing on paper, Blank asks, with *I'd stopped, take that time off* and *Yes, still going*.
- **Ending early.** The close button in the sitting's bar (*End the sitting*) asks first: the rounds already scored are saved, and the round under way is not.
- **The screen stays on** while you read and while you write on paper, where the browser allows it.

### The star life cycle

- **Life.** A sitting counts once it has a full round. It sets the star's life to its best full round's score, the share of points got, and the life then falls in a straight line, at a rate that takes a full star to nothing in S days.
- **How long a star lasts.** S starts at 8 days. Each later sitting that counts multiplies it by an amount set by its first full round: 2.2 at 85% or more, 1.5 at 60% or more, 1.1 at 40% or more, and 0.75 below that. It rises only when that round was from memory, the first of the sitting with nothing read before it; after reading, or a round with hints, S stays as it was at best. A rise counts in full only when at least half of S has passed since the last sitting that counted, so testing twice in an evening stretches it less. S stays between 5 and 180 days.
- **Stages.** With more than three quarters of its life left a star is *Shining* (remembered), with more than half *Cooling* (starting to fade), with more than a quarter a *Red giant* (fading fast), and with any left *Dying* (nearly forgotten). With none left it goes *Supernova* (forgotten) for 2 days, and is then a *Remnant*, which fades away over 21 days. A topic never tested is *Not lit yet*.
- **Healing.** A sitting heals a star in trouble (a red giant, a dying star, a supernova or a remnant) when it leaves it shining or cooling. The first sitting that counts lights a new star.
- **What to do next.** The most urgent stars are the dying ones, soonest to go first, then the supernovas, newest first, then the red giants. In the two weeks before an exam in Tidal, that subject's stars come first until every one of them is shining or cooling: the most urgent, then the remnants, then the ones not lit yet. With more than one exam that near, the nearest goes first. The sky's key says what each stage asks for: *Test it to light it*, *Nothing to do yet*, *Test it soon*, *Test it to heal it*, *Test it now* or *Test it to reignite it*.

### Tonight

- **Your sky tonight.** A window that frames every star there is, so a few fill it and it widens as topics are added. Beside it are the stars that need you (the dying ones, the supernovas and the red giants): "N stars need you", the first three by name with how long each has left, or "Nothing needs you tonight." The window names the constellations, and a star only when it is pointed at or reached with the keyboard.
- **One button** for what to do: *Carry on* a sitting left open, or else the star to do next, such as *Heal* and its name. That is the most urgent star, or with none, the latest remnant, then one not lit yet, then the faintest star still lit. When an exam puts a star first, a line over the button says which, such as *CSC2032 exam in 8 days*; the stars that need you stay in order of urgency beside it.
- **Four figures.** *Next exam*: how far off, its name, when and where, from Tidal, until it is over. *Still bright*: how many stars are bright, how many are in trouble, dying or lost, and which goes first. *Revising this week*: the time, the sittings, and whether Tidal counted them. *Healed this week*: how many, and the last one healed.
- **The supernova moment.** A star that has gone supernova in the last 14 days, unseen, is shown once, with *Reignite it* and *Not now*.
- Coming back to Tonight after more than 10 minutes away loads it again.

### The sky

- **Constellations.** Each subject has a region of the sky, and each of its topics a star there, placed once and never moved. A constellation grows outwards from the middle of its region and keeps a wide gap from the others. The sky has no edge: it grows as topics are added, a big one opens on the constellation of the star to do next, and a drag shows the rest. Chips choose one constellation, or *All*, which shows the whole sky at once: zoomed out, the stars keep their size on screen. A name never covers a star or another name: one with no clear place shows once zoomed in.
- **Cards.** A star's card has its stage, its subject, how long it stays bright or when it goes supernova, its last score, when it was last tested, its points and rounds so far, its button and *Open the topic*. A constellation's card has its next exam, how its stars stand, the ones that need you and a button for the one to do; with nothing picked, the sky's card says the same for every subject. *Key* shows what each stage means.
- **Moving around.** Drag, pinch, the wheel, the zoom buttons, or + and -. With the keyboard, the arrows move to the nearest star that way, Page Up and Page Down to the previous and next, Home and End to the first and last, and Escape closes a card.

### Topics and sources

- **Topics** lists every subject's topics, constellation by constellation. A topic opens its page, and a subject's name opens the sky on its constellation. A subject removed in Tidal says "Removed in Tidal. Its stars stay in your sky."
- **The topic page.** The star, a chart of its life over the last 60 days, its sittings (Day, From memory, Best, Rounds, Time), the points most often missed (up to five), and its points. *Tidy the points* edits a point, joins it with the one below or removes it. The topic can be renamed, and deleted after a question (*Delete it* or *Keep it*), which removes its sittings and photos too.
- **Looking back.** A sitting on the topic page opens on a page of its own, a round at a time: what was written, or the photo of the page, beside the points missed, partly got and got. A round on the missed points, or with hints, says so. The points are the topic's as they are now, and the page says how many have been tidied away since.
- **New topic**, in four steps: the subject (or *Add a subject*, which adds it in Tidal), what to recall it from, the part to pick, and its name (*Add the topic*). A subject removed in Tidal takes no new topics.
- **Your notes.** Write a note in Blank, or pick one written before. One point per line; a line starting with `#`, `##` or `###` is a heading, a hint rather than a point; `-`, `*` or `•` at the start of a line is dropped. What is being written is kept in the browser until it is saved or cancelled. A note that the writer can't keep as it is, with key facts, pictures or longer paragraphs, can't be edited there.
- **From Notes**, for accounts signed in through Tidal: the account's notes in Notes, the subject's first and then the others, found by title or notebook. Picking one shows its sections; continuing keeps a copy of the note in the subject, made from what Notes holds. A copy can be refreshed from Notes, but not edited in Blank.
- **A topic for each heading.** A note with headings can become several topics at once, up to 100. *Make 8 topics, one per heading*, beside *Continue*, makes one of each heading ticked, or for the whole note one of every heading shown (the first two levels the note uses). A point goes to the nearest of those headings above it, so no two topics share one, and what comes before the first heading is a topic named after the note. Each is named after its heading, and any name can be changed, or its topic left out, before they are added. A name the subject already has starts unticked, so coming back to a note adds only what is new.
- **Lecture slides.** A PDF, uploaded and read in the browser, up to its first 400 pages. Each slide's title is the largest text in its top part; lines that repeat on many slides, such as footers, are dropped; and a slide with no text left, or one that is mostly a picture, becomes one point for the whole slide. A PDF locked with a password is refused ("That PDF is locked with a password.").
- **Key facts.** One topic from every key fact in the subject's notes: the passages, lines and pictures marked in Notes, which come with a note brought in with *From Notes*.
- **Points.** Paragraphs are split into sentences (never at "Dr." or "Fig."), each a point; a list item stays one point, and a picture or a whole slide is one point that can be half lit. Headings and slide titles become hints, except a heading that only repeats the topic's name.

### Studying with Tidal

Once Blank and Tidal are linked (see [step 6](#6-link-blank-and-tidal)), Blank works with Tidal's subjects, exams and timer. Blank talks to Tidal only: for it, Tidal reads notes from Notes, asks the AI to write cards and adds them to GetFlashed.

- **Subjects and exams.** Blank reads the account's subjects and exams from Tidal at the first page after signing in, and then at most every 5 minutes. A page waits about 2 seconds at most for Tidal, and otherwise uses the copy Blank has. A subject whose name starts with a module code, such as "CS101 Algorithms", is shown by its code. *Add a subject* adds one in Tidal, and Notes and GetFlashed then make its folder and deck at their next sync. A subject deleted in Tidal keeps its constellation while it has stars. Blank reads exams and never changes them.
- **The timer.** Starting a sitting starts Tidal's timer on the subject, with the topic's name, unless Blank's timer already runs there. While the sitting goes on, Blank tells Tidal at most once a minute that you are there, so Tidal's auto-pause does not stop it; reading and writing on paper count as being there for up to 3 hours. At the finish Blank stops the timer, but only while it is still Blank's own on that subject: a timer started in Tidal or in another app is left alone, and if another sitting on the subject is still in use, on another device for example, it is handed the timer instead. A stop that fails is tried again every hour for a day. The sitting's bar says *Counting in Tidal* while Tidal counts it, and deleting a star stops its timer first.
- **Notes from Notes.** *From Notes* in New topic lists the account's notes in Notes, each with the subject its notebook belongs to, as Tidal reads them from Notes.
- **Cards written by AI.** Blank holds no AI key and has no AI setting: it asks Tidal, which calls Anthropic with the key the account saved in Tidal's Settings (*AI*), using Tidal's fast model, and the cost goes on that Anthropic account. It asks once each time cards are drafted, or once for every 40 points missed, and says so when they couldn't be written, with *Ask the AI again*. Cards drafted earlier in a sitting are used again, unless a later round misses a point they don't cover.
- **Cards to GetFlashed.** The cards from a sitting go through Tidal to the deck GetFlashed keeps for the subject. When the subject has no deck yet, Blank says "This subject has no GetFlashed deck yet. Open GetFlashed once so Tidal can make one, then send again." A send that stops part-way says how many cards arrived.
- **Test me on this.** When Tidal has given Notes Blank's address, *Test me on this* in Notes opens New topic at `/new?notes=<id>&heading=<text>`, with the note chosen, its subject picked and the heading's section selected. A link opened while signed out is kept for 15 minutes, through signing in.

### Accounts and signing in

There are no passwords in Blank: people sign in through Tidal, and Tidal's admin approves every new account.

- **The front page.** Signed out, the page shows a made-up sky (*Preview · made-up data*) with its numbers: how many stars are in each stage, and the week's made-up revising. No account's data is ever shown there.
- **Signing in.** The sign-in card ("Keep your sky") offers *Continue with Google* (when Tidal offers Google), *Sign in with Tidal* and *New here? Create an account*. Each sends the browser to Tidal, which checks who the person is and sends the browser back signed in. The steps are in [How Blank and Tidal talk](#how-blank-and-tidal-talk).
- **Waiting for approval.** A new account can sign in, but sees the front page with a waiting card until the admin approves it in Tidal. The card checks every 30 seconds, and whenever the page comes back into view, and opens the account's sky as soon as it is approved.
- **Staying signed in.** A device stays signed in until its session has gone 90 days unused. An account keeps its newest 50 sessions.
- **When access ends.** Tidal ends an account's access when its password is changed or reset, on *Sign out everywhere*, and when the account is declined or deleted. Blank asks Tidal about an account in use at most once a minute, and signs out every device of an account whose access has ended; a page left open then shows the way to sign in, and a sitting keeps what is written on screen until it is. While Tidal can't be reached, everyone signed in carries on.
- **Signing out.** The account menu shows the name, *Signed in with Tidal*, *Open Tidal* and *Sign out*. Signing out ends this device's session only, tells the browser to drop what it cached for Blank, and removes the drafts and rounds in progress kept in this browser.
- **Sample accounts.** When the server runs with `BLANK_PREVIEW=1`, the sign-in card also offers *Look around with sample data*. Each press makes a new account with a made-up sky (three subjects, 28 topics at every stage of a star's life with the sittings behind them, notes, key facts, exams and coursework) and signs the browser in to it. A sample is never linked to Tidal: its subjects and cards stay in Blank, it has no notes from Notes and no AI, and its sittings run no timer. It lasts a day, after which it and its files are removed; *Leave the sample*, in the account menu, signs out of it.
- **Deleted accounts.** Every hour, first a minute after a start, Blank asks Tidal for the accounts it has deleted. Their sessions end at once, and seven days after the deletion their data and files are removed. The admin's data is never removed.

### Layout and appearance

- **Dark** throughout, a night sky.
- **Phones**: at 760 pixels wide or less, the parts move to a tab bar at the bottom. Typing in a sitting takes one screen, which fits above the phone's keyboard: the sheet scrolls inside itself, and *Mark it* is always in reach.
- **Wide screens**: from 1700 pixels across, Tonight, Topics and the header widen to nine tenths of the window (up to 1960 pixels), New topic is shown a size larger, and on screens at least 1000 pixels tall the sitting's text and buttons grow.
- **Home screen**: Blank can be added to a phone's home screen, or installed from a desktop browser, and opens there in a window of its own. It needs a connection.
- **Reduced motion**: with the system's setting for less motion, the blank is a plain fade, the stars stop moving, and the heal and supernova moments show still.

## Architecture

```mermaid
flowchart LR
    browser["Browser: the Blank page"] -->|"/api with the session cookie"| server["Blank server (Node)"]
    server --> data[("BLANK_DATA: blank.db and files/")]
    browser -->|"sign-in"| tidal["Tidal"]
    server -->|"/internal with the app key and a grant"| tidal
    tidal -->|"reads notes"| notes["Notes"]
    tidal -->|"adds cards"| getflashed["GetFlashed"]
    tidal -->|"has cards written, on the account's own key"| anthropic["Anthropic API"]
```

### Front end

- **React 19 and TypeScript**, built by Vite into `dist/`; `npm run build` checks the types with `tsc` first. The page has its own small router (`src/lib/router.ts`).
- **Libraries.** Icons come from `lucide-react` and the Jost font from Fontsource, served from the same origin. PDFs are read and drawn with PDF.js (`pdfjs-dist`, its legacy build); its character maps, colour profiles, standard fonts and WebAssembly decoders are in `public/pdfjs/`, served from the same origin too.
- **Storage in the browser.** Only what isn't saved yet: the round under way with what is typed, and a note being written, kept in `localStorage` under keys that start with `blank:` and name the account, and a *Test me on this* link waiting for a sign-in, in `sessionStorage`. Signing out removes them.

### Server

`server/server.mjs` is one Node process built only on Node's own modules (such as `node:http`, `node:sqlite`, `node:fs` and `node:crypto`) and the global `fetch`, so nothing is installed on the server. It serves:

- the built page from `dist/`: any address that is not a file of the build gets `index.html`, and the hashed files under `/assets/` are cached for a year;
- the page's JSON API under `/api`, with the session cookie, including each account's uploaded files;
- the sign-in through Tidal, at `/auth/start` and `/auth/callback`.

It has no routes for Tidal or any other server to call. Four sweeps run a minute after the start and then every hour: the accounts Tidal has deleted (when Tidal is linked), the sample accounts made a day or more before, the sittings left with no activity for 12 hours (with any timer stop still owed tried again), and the uploads that nothing names, once they are a day old. Hourly too, the space of deleted rows goes back to the disk.

One process answers everyone, so no account may have too much of it at once: 16 requests being answered at a time, 6 for a sample account and 24 for all of them together, and 300 requests in 5 minutes for one visitor's samples. Past that the answer is 429. Uploaded files are left out of the count. A JSON body has a minute to arrive, and a connection on which nothing moves for two minutes is closed.

Days and weeks (Tonight's date, a week from Monday, how far off an exam is) follow the time zone in `TZ`, which Blank sets to `Europe/London` when it is not set.

### Storage

The server keeps everything in `BLANK_DATA`:

```
BLANK_DATA/
  blank.db       the SQLite database: accounts and sessions, and each account's subjects, exams,
                 notes and PDFs, topics, sittings, rounds and cards
  blank.db-wal   SQLite's write-ahead log, with blank.db-shm beside it
  flow-key       signs the sign-in cookie; made on the first start
  files/         uploaded PDFs and photos of written pages, and the pictures in notes
```

The folder and `files/` are made with mode 700, and the database's files, `flow-key` and every uploaded file with mode 600. The database uses write-ahead logging and foreign keys, so deleting an account or a topic takes its rows with it. What is deleted is written over in the file, not only let go of.

An upload is named `<account number>-<24 random hexadecimal characters>.pdf` or `.jpg`, and a picture in a note `<account number>-<the first 24 hexadecimal characters of its SHA-256>` with `.png`, `.jpg`, `.gif` or `.webp`, so the same picture is kept once per account. A file arrives under a `.part` name and takes its own only once it is whole. A file stays while anything of its account names it; the hourly sweep removes those nothing names, and any `.part` left behind, once they are a day old.

When a note's content changes while topics are made from it, the old content is kept for those topics, out of every list, and goes with the last of them.

### How Blank and Tidal talk

Blank calls Tidal's `/internal/*` routes with `Authorization: Bearer <TIDAL_APP_KEY>`, and for anything of an account's own adds the account's grant as `X-Tidal-Grant`. Tidal never calls Blank, and Blank never talks to Notes or GetFlashed.

**Signing in**, an authorisation code flow with PKCE:

1. *Sign in with Tidal*, *Continue with Google* and *Create an account* go to `/auth/start?via=password`, `google` or `signup`. Blank makes a random state and a PKCE verifier (32 random bytes each), keeps them in the flow cookie (signed with HMAC-SHA256 under `flow-key`, for 10 minutes), and sends the browser to Tidal's `/connect?app=blank&state=<state>&code_challenge=<challenge>&via=<via>`, the challenge being base64url(SHA-256(verifier)).
2. The person signs in or creates an account in Tidal and approves, and Tidal sends the browser back to `/auth/callback?code=<code>&state=<state>`.
3. Blank checks the state against the cookie, which works once, and swaps the code and the verifier at Tidal's `POST /internal/connect/token`, with its key, for the account and a grant. A declined account is refused. Blank keeps the grant, ends any session the browser already had, makes a new one and sets the session cookie.

A sign-in that fails goes back to `/?signin=failed`, and the page says "Signing in didn't finish. Try again."; when Tidal can't be reached, "Tidal can't be reached right now."; and past 30 starts, or 30 returns, from one address in 15 minutes, "Too many sign-in attempts. Try again in a few minutes." The log says why, never with the code, the state, the verifier or the grant.

**What Blank asks of Tidal:**

| Call | When |
| --- | --- |
| `POST /internal/connect/token` | At each sign-in, with the key alone. |
| `GET /internal/account` | At most once a minute for an account in use, to learn whether its access still stands. Only a 403 `grant_ended` with the reason `revoked`, `declined` or `deleted` signs the account out; anything else, Tidal being unreachable included, leaves it signed in. |
| `GET /internal/study/blank` | The account's subjects and exams, at the first page after signing in and then at most every 5 minutes (30 seconds after a failure while Blank has no copy yet). Subjects are matched by Tidal's id, and the exams replaced as a set. Tidal's answer is checked first: names up to 200 characters, colours as `#rrggbb`, and exam times from the year 2000 to 2100. A row that fails is left out, and logged by its reason only. |
| `POST /internal/subjects/blank` | *Add a subject*, in New topic. |
| `GET /internal/timer?app=blank`, `POST /internal/timer` | A sitting's timer: `start`, with Tidal's id for the subject (`subjectId`) and the topic's name as the detail; `activity`, at most once a minute; and `stop`, at the finish, only once reading the timer has shown that it is still Blank's on that subject. |
| `GET /internal/notes/list`, `GET /internal/notes/item?id=<id>` | *From Notes* and *Test me on this*: the list of the account's notes, and one note, which Tidal reads from Notes. |
| `POST /internal/ai` | Cards written by AI, as they are drafted: the topic's points as text, with the missed ones marked, for Tidal's fast model, at most 40 missed points a call. Tidal answers 409 for an account with no AI key. Then, or when a call fails, the cards are cut from the points themselves. |
| `POST /internal/cards` | Cards for GetFlashed, at most 50 cards and about 900 kB a call, which Tidal adds to the subject's deck. |
| `GET /internal/deleted-accounts` | Every hour, first a minute after the start, with the key alone. |
| `GET /api/auth-options` | Tidal's public answer on whether to offer Google, asked at most every 5 minutes (after a failure, again in 30 seconds). |

Each call waits up to 10 seconds, the study and timer calls up to 2 seconds, since a page waits on them, and the AI's up to 95 seconds, just past the 90 that Tidal gives it. A reply over 2 MB is not read (8 MB for the list of notes, 24 MB for one note), and a redirect counts as a failure.

**The admin.** The account named by `TIDAL_ADMIN_ACCOUNT_ID` is the admin in Blank: it has no limit on files, sources, topics or rounds, it can still save while the disk is short of space, and its data is never removed for a deletion. Whether an account is the admin is Blank's own setting, never Tidal's word.

## Getting started

### Requirements

- **Node 22.13 or newer** (`engines` in `package.json`), to build the page and run the server, which uses `node:sqlite` without a flag; the tests need 22.15. The unit in [Deployment](#deployment) runs it on Node 24.
- **npm**, to install the page's dependencies and build it. The server itself has no dependencies.
- **[Tidal](https://github.com/NAmondsenn/tidal)**, for anyone to sign in. Without it the page shows only the made-up sky and, when they are turned on, sample accounts.

### Run it locally

Install the page's dependencies and build it once, then start the server. It needs an admin account id, a lowercase UUID, before it will start; for a first look, any will do:

```bash
npm install
npm run build
BLANK_PREVIEW=1 TIDAL_ADMIN_ACCOUNT_ID="$(node -e 'console.log(crypto.randomUUID())')" npm start
```

Then open http://127.0.0.1:8795. With no Tidal, nobody can sign in, and the log says so; with `BLANK_PREVIEW=1`, *Look around with sample data* opens a sample account, which needs no Tidal. Without `npm run build` the server has no page to show, and answers 503 `Blank has not been built yet.` Data goes to `data/` in this folder, which git ignores.

To sign in, run Tidal beside it with Blank linked: give Tidal `TIDAL_BLANK_URL=http://127.0.0.1:8795` and a `TIDAL_BLANK_KEY` of 32 or more characters, and start Blank with the same key, Tidal's addresses and the admin's id in that Tidal (see [step 6](#6-link-blank-and-tidal)):

```bash
TIDAL_ADMIN_ACCOUNT_ID=<the admin's id in Tidal> TIDAL_URL=http://127.0.0.1:8790 TIDAL_PUBLIC_URL=http://127.0.0.1:8790 TIDAL_APP_KEY=<the same key> npm start
```

Open Blank at the address Tidal has for it (`TIDAL_BLANK_URL`): the sign-in comes back there, and its cookie belongs to that address. Notes from Notes and cards to GetFlashed also need those apps linked to the same Tidal.

### Working on the page

The page is in `src/`. `public/` holds the files copied into `dist/` as they are: the icons, the web app manifest and PDF.js's data in `pdfjs/`. To change the page, run the server in one terminal and Vite's dev server in another:

```bash
npm run dev
```

Then open the address it prints. It reloads as you edit and passes `/api` and `/auth` on to the server at `BLANK_SERVER`, `http://localhost:8795` unless set. With `BLANK_PREVIEW=1` on the server, a sample account gives a signed-in page to work on without Tidal. `npm run build` checks the types with `tsc` and builds the page into `dist/`, which the server serves (`BLANK_DIST` moves it).

### Configuration

The server reads these environment variables once, at the start, and an empty value counts as not set. A value that breaks its rule stops the start with a one-line message and exit status 78.

**The server**

| Variable | Default | Purpose |
| --- | --- | --- |
| `TIDAL_ADMIN_ACCOUNT_ID` | none | **Required.** The admin's account id in Tidal, a lowercase UUID (see [step 3](#3-the-settings-file)). Without it, or with anything but a lowercase UUID, Blank does not start. |
| `PORT` | `8795` | The port to listen on, a whole number from 1 to 65535. |
| `HOST` | `127.0.0.1` | The address to listen on: this machine only, unless set. |
| `BLANK_DATA` | `data/` here | Where the database, `flow-key` and the uploaded files are kept (see [Storage](#storage)). |
| `BLANK_DIST` | `dist/` here | Where the built page is (made by `npm run build`). |
| `BLANK_PREVIEW` | off | `1` offers signed-out visitors sample accounts (see [Accounts and signing in](#accounts-and-signing-in)); `0`, or leaving it out, does not. Any other value stops the start. |
| `TZ` | `Europe/London` | The time zone for days and weeks: Tonight's date, the week from Monday, and how far off an exam is. |

**Tidal**

| Variable | Default | Purpose |
| --- | --- | --- |
| `TIDAL_URL` | none | Tidal's address as this server reaches it, such as `http://127.0.0.1:8790`, for the calls between the servers. |
| `TIDAL_PUBLIC_URL` | none | Tidal's public address, where the browser is sent to sign in, and the link to Tidal in the account menu. |
| `TIDAL_APP_KEY` | none | Blank's key to Tidal, the same as Tidal's `TIDAL_BLANK_KEY`, 32 or more characters. |

Both addresses must be `http` or `https`, with no name, password, query or `#`, and lose any `/` at their end. Without all three, nobody can sign in: the server still starts, says so in its log, and shows the made-up sky.

**Limits**

| Variable | Default | Purpose |
| --- | --- | --- |
| `BLANK_FILES_LIMIT_BYTES` | `1073741824` (1 GB) | How many bytes of files one account may keep: PDFs, photos of written pages and pictures in notes. The admin has no limit. |
| `BLANK_SAMPLE_FILES_LIMIT_BYTES` | `10485760` (10 MB) | The same for a sample account, whose rows count against it too. There are at most 100 samples at once, so together they stay within 100 times this. |
| `BLANK_MIN_FREE_BYTES` | `1073741824` (1 GB) | The free space kept on the disk that holds `BLANK_DATA`: below it, nobody but the admin adds a file or saves a change. |

These three take a whole number of bytes, in digits only; `0` is allowed.

Vite's dev server reads one more, `BLANK_SERVER` (`http://localhost:8795` unless set): the server it passes `/api` and `/auth` on to.

## Deployment

These steps make Blank a systemd service on a Linux server or container, as root there, on the same machine as Tidal. They assume it already has a Cloudflare Tunnel or another way in from the internet with HTTPS. The page is built first, on the machine you build on, from a checkout of this repo; `<server>` below stands for the server's address over SSH.

### 1. Node 24 in `/opt/node24`

Blank needs Node 22.13 or newer, and the unit in step 4 starts `/opt/node24/bin/node`. A server set up for Tidal as its README describes already has it. Otherwise put Node 24 there; these commands install 24.22.0, and for another 24.x, change the version in each name.

```bash
apt update && apt install -y curl xz-utils
cd /root && curl -fsSLO https://nodejs.org/dist/v24.22.0/node-v24.22.0-linux-x64.tar.xz -O https://nodejs.org/dist/v24.22.0/SHASUMS256.txt
grep ' node-v24.22.0-linux-x64.tar.xz$' SHASUMS256.txt | sha256sum -c -
tar -xJf node-v24.22.0-linux-x64.tar.xz -C /opt && ln -sfn /opt/node-v24.22.0-linux-x64 /opt/node24
```

The checksum line must say `OK` before you unpack.

### 2. The user and the files

```bash
useradd --system --home /var/lib/blank --create-home --shell /usr/sbin/nologin blank && chown blank:blank /var/lib/blank && chmod 700 /var/lib/blank
```

`/var/lib/blank` holds the database, with every account's subjects, topics and sittings, and the uploaded files. To keep them on a disk or volume of their own, mount it there before this line (`useradd` then warns that the folder exists, which is harmless).

On the build machine, build the page and copy it across with the server. The server needs only `dist/` and `server/`, and nothing installed beside them:

```bash
npm ci && npm run build
tar -czf - dist server | ssh root@<server> 'mkdir -p /opt/blank && tar -xzf - -C /opt/blank --no-same-owner'
```

### 3. The settings file

`/etc/blank.env` holds the settings that are not in the unit. Make it readable by root only:

```bash
install -m 600 /dev/null /etc/blank.env
```

Then add the settings with an editor, one per line:

```
TIDAL_ADMIN_ACCOUNT_ID=<the admin's account id in Tidal>
TIDAL_URL=http://127.0.0.1:8790
TIDAL_PUBLIC_URL=https://<Tidal's public address>
TIDAL_APP_KEY=<Blank's key, the same as TIDAL_BLANK_KEY in Tidal's settings (step 6)>
```

To find the admin's id, sign in to Tidal as the admin and open `https://<Tidal's public address>/api/me`: it is `user.id`, in the account whose `role` is `admin`.

`BLANK_DATA` and `PORT` are set in the unit; leave them out of this file, which would override them (systemd lets `EnvironmentFile=` override `Environment=`). `BLANK_PREVIEW=1` goes here to offer sample accounts, and the limits if the defaults do not suit.

### 4. The unit

Write the unit, then start it:

```bash
cat > /etc/systemd/system/blank.service <<'EOF'
[Unit]
Description=Blank
After=network-online.target
Wants=network-online.target

[Service]
User=blank
Group=blank
WorkingDirectory=/opt/blank
Environment=BLANK_DATA=/var/lib/blank
Environment=PORT=8795
EnvironmentFile=/etc/blank.env
ExecStart=/opt/node24/bin/node server/server.mjs
Restart=on-failure
RestartSec=3
RestartPreventExitStatus=78
MemoryMax=512M
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/blank

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload && systemctl enable --now blank
```

That starts Blank now and on every boot, as the `blank` user from `/opt/blank`, with `BLANK_DATA=/var/lib/blank` and `PORT=8795`, on Node 24, and restarts it 3 seconds after a failure. It may write only to `/var/lib/blank`, and is restarted if it ever takes more than 512 MB of memory (it usually needs under 100). `systemctl status blank` should show it running, and `journalctl -u blank` should say `blank on http://127.0.0.1:8795`.

A start that needs a person, such as a missing or wrong setting or a data folder that can't be opened, says why in one line and exits with status 78. The unit's `RestartPreventExitStatus=78` stops systemd retrying, since a retry would fail the same way. Fix the cause, then `systemctl start blank`.

### 5. The tunnel

Add a public hostname to the tunnel with the service `http://127.0.0.1:8795`. The tunnel provides HTTPS (turn on *Always Use HTTPS* for the domain, so a first visit over plain HTTP is sent there too), under which the cookies are `Secure` and carry the `__Host-` prefix (see [Security and privacy](#security-and-privacy)). Put nothing in front of the hostname that asks visitors to sign in, such as an access policy: the sign-in has to reach Blank, and the server itself refuses every request for an account's data that has no valid session.

With `HOST` at `127.0.0.1`, its default, nothing else on the network can reach Blank. Blank trusts the visitor's address the tunnel passes on (`cf-connecting-ip`), for its rate limits, only on connections from this machine, and takes a request as HTTPS when the tunnel says so (`cf-visitor` or `x-forwarded-proto`). Behind another proxy, such as nginx or Caddy, have it set `cf-connecting-ip` to the visitor's address and `x-forwarded-proto` to the scheme itself, replacing whatever the visitor sent: otherwise a visitor could give a new address each time and pass the limits.

### 6. Link Blank and Tidal

Blank and Tidal share one key. Make it (`openssl rand -hex 24`) and put it in both settings files: in Tidal's `/etc/tidal.env` as `TIDAL_BLANK_KEY`, with Blank's public address as `TIDAL_BLANK_URL`; and in `/etc/blank.env` as `TIDAL_APP_KEY`, beside `TIDAL_URL` and `TIDAL_PUBLIC_URL` (step 3). Tidal's keys for its apps must all differ. Then restart both:

```bash
systemctl restart tidal blank
```

Tidal sends the browser back to `TIDAL_BLANK_URL` after a sign-in, and gives that address to Notes for *Test me on this*. Notes from Notes and cards to GetFlashed need those two apps linked to Tidal as well, with the addresses at which Tidal reaches them on this machine in Tidal's settings (`TIDAL_NOTES_INTERNAL_URL` and `TIDAL_FLASHCARDS_INTERNAL_URL`; see Tidal's README).

### Running it

#### Updating

Build the new version on the build machine, copy it across in place of the old page and server, and restart:

```bash
npm ci && npm run build
tar -czf - dist server | ssh root@<server> 'rm -rf /opt/blank/dist /opt/blank/server && tar -xzf - -C /opt/blank --no-same-owner && systemctl restart blank'
```

The database and files in `/var/lib/blank` are not touched, and `/etc/blank.env` and the unit stay as they are.

#### Backups

Back up `/var/lib/blank`: `blank.db` with `blank.db-wal` and `blank.db-shm`, `flow-key`, and `files/`. While Blank runs, recent changes may still be in `blank.db-wal`, so a copy taken then can miss them or catch the database between two writes; for an exact copy, stop Blank first (`systemctl stop blank`), copy the folder, and start it again. To put a copy back, stop Blank, replace the folder's contents with the copy, owned by `blank`, and start it.

#### Storage and the file limits

Each account may keep 1 GB of files (`BLANK_FILES_LIMIT_BYTES`): PDFs, photos of written pages and the pictures in notes. A sample account may keep 10 MB (`BLANK_SAMPLE_FILES_LIMIT_BYTES`), its rows included (up to 3 MB of it), and 200 files, and the admin has no limit. Uploads still arriving count too, so two at once can't both pass the limit. Over it, a new file is refused: "There isn't room for this in your 1 GB for files. Remove a PDF or a topic with photos to make room."

While the disk holding `/var/lib/blank` has less than 1 GB free (`BLANK_MIN_FREE_BYTES`), nobody but the admin adds a file ("The server is short of space, so new files can't be added right now.") or saves a change ("The server is short of space, so changes can't be saved right now."). Signing out and removing things still work.

Accounts other than the admin's also have caps on what they keep, each refused with a sentence: 500 notes and PDFs, 1,000 topics and 200 rounds a sitting. A sample keeps up to 12 subjects, 50 notes and PDFs, 100 topics, 1,000 sittings, 5,000 rounds and 200 cards. To change a file limit, edit `/etc/blank.env` and restart Blank; for more room on the disk, grow the disk or volume that holds `/var/lib/blank`.

#### Logs

`journalctl -u blank`. Besides the start-up lines, it says why a sign-in failed, when Tidal could not be reached or ended an account's access, when rows from Tidal were left out (by reason only), when a sweep failed, each deleted account whose data was removed (`Removed the data of a deleted account (<id>).`), and how many sample accounts were removed. A sign-in code, state, verifier, grant or key is never logged.

#### If someone can't sign in

Passwords belong to Tidal, so a forgotten one is reset in Tidal, and nothing in Blank changes. A new account waits for the admin's approval in Tidal. Sign-in starts are limited to 30 per address in 15 minutes. If Tidal can't be reached, the sign-in says so, and everyone already signed in carries on: only Tidal saying that an account's access has ended (revoked, declined or deleted) signs it out.

### Upgrading

Version 1.0.0 is Blank's first release. Before the first start of a later version, stop Blank and copy `/var/lib/blank` aside. To go back, stop Blank, put back that copy and the old code, and start it.

## Testing

| Command | What it runs |
| --- | --- |
| `npm test` | Every `test/*.test.mjs` with Node's own test runner, one file at a time, with type stripping, so the page's helpers in `src/lib/` are tested in Node too. Most of them start the real Blank server on free ports with temporary data, against a stand-in for Tidal (`test/testing/fake-tidal.mjs`) that answers as Tidal does for the apps' keys, so they need nothing else checked out. Run `npm install` first: one test reads the PDF.js build the page ships. |
| `npm run build` | The type check (`tsc --noEmit`) and the production build. |

A few tests skip themselves where the machine can't do what they check: connecting from `127.0.0.2`, or folder modes, which root ignores.

## Project structure

| Path | Contents |
| --- | --- |
| `index.html` | Vite's starting file for the page (the built one is `dist/index.html`) |
| `src/main.tsx`, `src/App.tsx` | The page's entry point and top level: the header, the tab bar, the account menu and the routes |
| `src/pages/` | Tonight, the Sky, Topics, the topic page, a past sitting looked back at (`LookBack.tsx`), New topic (its steps in `newtopic/`), the sitting (its steps in `sitting/`), and the front page with the sign-in and waiting cards (`SignIn.tsx`) |
| `src/components/` | The night sky, the stars, the constellations, the cards and the heal and supernova moments (`stars/`); the material as a sitting shows it, slides drawn from PDFs, and tidying points |
| `src/lib/` | The API client, the router, double clicks and taps, the on-screen keyboard, reading PDFs, making points, the sitting's rules, the words for looking back at one, the sky's layout and words, Tonight's figures, notes from Notes, the types and helpers |
| `src/styles/` | The design tokens and the page's frame |
| `public/` | Files copied into `dist/` as they are: the icons, the web app manifest and PDF.js's data (`pdfjs/`) |
| `dist/` | The built page, made by `npm run build` (git ignores it) |
| `vite.config.ts`, `tsconfig.json` | The build and the dev server's proxy; the type checks |
| `server/server.mjs` | The server: the routes, uploads and files, the page, and the start-up |
| `server/*.mjs` | Its parts: `config` (the settings), `http`, `db` (the database), `auth` (sign-in through Tidal), `accounts` (accounts, grants and sessions), `stars` (the star life cycle), `sky` and `sky-data` (where constellations and stars go), `stats` (Tonight's figures), `sittings`, `cards` (cards drafted from the points missed), `storage` (room for files), `tidal-client`, `tidal-sync` (subjects, exams and the timer), `deleted` (deleted and sample accounts), `preview` and `seed` (the made-up sky and the sample), `repeat` (the sweeps) and `log` |
| `test/` | The tests, and in `test/testing/` the stand-in for Tidal and the helpers |
| `docs/release-notes/` | The notes for each release |

## API overview

### Conventions

- Requests and replies are JSON, except uploads, which are sent as they are, and files. An error is `{ "error": "<sentence>" }`, and an unexpected one is 500 `Something went wrong.` Replies carry `Cache-Control: no-store` unless said otherwise below.
- A JSON body must be sent as `application/json` (415 otherwise), be at most 4 MB, or 1 MB from a sample account (413), and be an object (400).
- Too many requests being answered at once, or from one visitor's samples, get 429 `That is a lot at once. Try again in a moment.` (see [Server](#server)).
- A change (`POST`, `PUT`, `PATCH` or `DELETE`) sent from another site's page, with an `Origin` other than this server's own or a `Sec-Fetch-Site` other than `same-origin`, is refused with 403 `Cross-site request refused.`
- The routes marked *Approved* need a signed-in, approved account: without a session they answer 401 `Sign in first.`, and a waiting account gets 403 `Your account is waiting for approval.`
- A `POST`, `PUT` or `PATCH` from anyone but the admin, other than signing out and uploads, which check their own room, answers 507 `The server is short of space, so changes can't be saved right now.` while the disk has less than `BLANK_MIN_FREE_BYTES` free.
- Subjects, sources, topics and sittings are numbered by the server. One that is not the account's own is 404 `Not found.`, and a subject removed in Tidal takes nothing new (409).

### Page API

| Route | Who | What it does |
| --- | --- | --- |
| `GET /api/me` | Anyone | `{ account, tidalUrl, preview }`: the signed-in account (`id`, `username`, `displayName`, `status` and `role`) or `null`, Tidal's public address, and whether sample accounts are offered. A check with Tidal that is due is waited for, up to 5 seconds. |
| `GET /api/auth-options` | Anyone | `{ google }`: whether to offer *Continue with Google*, as Tidal says. |
| `POST /api/logout` | Anyone | Ends this device's session, clears the cookie, and sends `Clear-Site-Data: "cache"`. |
| `GET /api/preview` | Anyone | The made-up sky for the front page, `{ subjects, stars, counts, healedThisWeek, minutesThisWeek, sittingsThisWeek }`, the same for everyone and cached for a minute (`public, max-age=60`). |
| `POST /api/preview/sample` | Anyone | With `BLANK_PREVIEW=1`, makes a sample account and signs this browser in to it; otherwise 404. At most 100 samples exist at once (503), 5 are made per address in 15 minutes (429, IPv6 addresses counted by /56), and 60 an hour in all (503). |
| `GET /api/sky` | Approved | `{ subjects, stars }`: every constellation, and every star with its stage. |
| `GET /api/home` | Approved | Tonight: `{ subjects, stars, today, nextExam, bright, week, healed, novaUnseen, open }`. |
| `POST /api/subjects` | Approved | `{ name }`, 1 to 80 characters: adds a subject in Tidal, or for a sample in Blank. 503 when Tidal can't be reached, 502 when it can't add it, 409 when the account has as many as Tidal can hold. |
| `GET /api/sources` | Approved | `{ sources, subjects, topics }`: the account's notes and PDFs, without their contents, its subjects, and the name and subject of each of its topics. |
| `GET /api/sources/<id>` | Approved | One note or PDF, with its contents. |
| `POST /api/sources` | Approved | `{ subjectId, kind, title, content }` (201): a `note` (up to 2,000 lines of up to 4,000 characters, and 40 pictures in PNG, JPEG, GIF or WebP, sent as `data:` addresses and kept as files, with captions up to 300 characters), or a `pdf` (one of the account's uploaded PDFs, with up to 600 slides). A title up to 200 characters. 507 past 500 notes and PDFs. |
| `PUT /api/sources/<id>` | Approved | Changes one. When topics are made from it, they keep the old content, and the answer is the new source with its own id. A copy of a note from Notes takes no new content (409). |
| `DELETE /api/sources/<id>` | Approved | Removes one, unless topics are made from it (409). |
| `GET /api/notes` | Approved | Notes from Notes, through Tidal: `{ notes: [{ id, title, notebook, updatedAt, headings, subjectId }] }`, newest first, up to 2,000. 404 for a sample. |
| `GET /api/notes/<id>` | Approved | One note from Notes, as blocks of headings, paragraphs, list items and pictures. 404 when it is no longer in Notes. |
| `POST /api/notes/<id>/copy` | Approved | `{ subjectId }`: keeps a copy of the note in the subject (201), or answers with the copy kept already (200), brought up to date when Notes has changed the note. |
| `POST /api/sources/<id>/refresh` | Approved | Reads a copy of a note from Notes again. |
| `GET /api/keyfacts/<subjectId>` | Approved | `{ facts }`: the key facts in the subject's notes, up to 2,001, which is one more than a topic can hold. |
| `POST /api/uploads?kind=pdf` or `kind=photo` | Approved | The file itself, a PDF as `application/pdf` or a photo as `image/jpeg`, with its `Content-Length`, up to 60 MB (413 past it); answers 201 `{ file }`, its name. Any other type, or a file whose first bytes are not a PDF's or a JPEG's, is 415, and one the account or the disk has no room for 507. |
| `GET /api/files/<name>` | Approved | One of the account's own files. A PDF may be cached privately for a year (`private, max-age=31536000, immutable`); photos and pictures are never cached. |
| `POST /api/topics` | Approved | `{ subjectId, sourceId, name, points, selection }`: a new topic, and its star in the subject's region (201). A name up to 120 characters, and 1 to 2,000 points. 409 when the source belongs to another subject, 507 past 1,000 topics. |
| `POST /api/sources/<id>/topics` | Approved | `{ topics: [{ name, points, selection }] }`, 1 to 100 of them, each as for `POST /api/topics`: new topics from one note, in its subject. All of them are added or none is: 201 `{ topics }`, or 507 when they would make more than 1,000. |
| `GET /api/topics/<id>` | Approved | `{ topic, subject, source, keyFacts, star, life, open }`: the topic, its star now, its life over the last 60 days, and its sitting left open, if any. |
| `PUT /api/topics/<id>` | Approved | `{ name, points }`: renames the topic or changes its points. |
| `DELETE /api/topics/<id>` | Approved | Deletes the star, with its sittings, rounds and photos, stopping Tidal's timer first if one of its sittings has it. |
| `POST /api/topics/<id>/nova-seen` | Approved | Notes that the supernova moment has been shown. |
| `POST /api/sittings` | Approved | `{ topicId, target }`, the target from 1 to 100, or 0 or none: starts a sitting, 201 `{ id, tidal }`, where `tidal` is `pending` while the timer is settled with Tidal, or `off`. |
| `GET /api/sittings/<id>` | Approved | One to look back at, `{ sitting, topic, subject }`: its scores, and each round with its marks (`results`), what was written (`attempt`) and its photo's name, and the topic's points as they are now. At most 4 MB of writing: an `attempt` past that is `null`. 404 for a sitting with no rounds. |
| `POST /api/sittings/<id>/activity` | Approved | `{ seconds, target, leaving, opened }`, each optional: the page's clock and what it is doing. Answers `{ ok, tidal }`, where `tidal` is `pending`, `counting` or `off`. The clock is kept to 12 hours. |
| `POST /api/sittings/<id>/rounds` | Approved | `{ n, kind, mode, looked, results, attempt, photo, seconds }`: a scored round, 201 `{ n, got, total }`. `n`, optional, is the number it should have: the same round sent again with it is kept once. `looked`, optional, is true when the material was read just before it. `kind` is `full`, `missed` or `hints`, `mode` is `typed` or `paper`, each result is 1, 0.5 or 0, and the attempt is up to 100,000 characters. A sitting takes up to 200 rounds; once it has ended, 409. |
| `POST /api/sittings/<id>/end` | Approved | `{ seconds }`: finishes the sitting and says what it did, `{ before, after, healed, firstLight, seconds, rounds, next, nextExam, tidal }`, `next` being the star to do next, `nextExam` the exam that puts it first (`{ code, days }`) and `tidal` `counted` or `off`. Asked again, it gives the same answer. |
| `POST /api/cards/drafts` | Approved | `{ topicId, points: [ids] }`, 1 to 200 of the topic's points: cards drafted from them, to look over, `{ cards: [{ front, back, points }], by, said, again }`. `points` are the ids a card covers. `by` is `ai`, or `lines` when the cards are cut from the points themselves, with why in `said` and, in `again`, whether asking again may help. Nothing is kept. |
| `POST /api/cards` | Approved | `{ subjectId, cards: [{ front, back }] }`, 1 to 200 cards, fronts up to 1,000 characters and backs up to 4,000: sends them through Tidal to the subject's deck in GetFlashed, 201 `{ sent, deck }`. 409 when the subject has no deck yet, 502 when GetFlashed can't be reached; a send that stops part-way says how many went, in `sent`. A sample keeps its cards in Blank. |

### Browser routes

| Route | What it does |
| --- | --- |
| `GET /auth/start?via=password`, `google` or `signup` | Starts a sign-in through Tidal. |
| `GET /auth/callback?code&state` | Where Tidal sends the browser back. It sets the session cookie and opens the page, or goes to `/?signin=failed`, or `/?signin=unreachable` when Tidal can't be reached. |

Both answer `GET` only (405 otherwise), and nothing else lives under `/auth`. Any other address outside `/api` is the page: a file of the build, or `index.html`, for `GET` and `HEAD`.

Blank has no internal API: no other server calls it.

## Security and privacy

- **No passwords.** Blank keeps none: people sign in through Tidal.
- **Tokens.** A session token is 32 random bytes that exist only in the browser's cookie; the server keeps a SHA-256 hash of it, so a copy of the database cannot be used to sign in, and every sign-in makes a new one. The sign-in itself uses PKCE and a random state, held in a cookie signed with HMAC-SHA256 under `flow-key`; a state works once, and is compared in constant time.
- **Grants.** Each account's Tidal grant is kept in the database and sent only to Tidal, never to the page.
- **Cookies** are `HttpOnly` and `SameSite=Lax`, with no `Domain`. Over HTTPS they are `Secure` and carry the `__Host-` prefix (`__Host-blank_session` and `__Host-blank_flow`), which a browser accepts only from this very host, so a page on another subdomain can't plant one; over HTTPS only those names are read. Over plain HTTP, as in development, they are `blank_session` and `blank_flow`.
- **Headers.** Every reply carries `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Permissions-Policy: camera=(self), microphone=(), geolocation=()`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin` and the Content Security Policy `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`, over HTTPS `Strict-Transport-Security: max-age=31536000`, and under `/api` `Cross-Origin-Resource-Policy: same-origin`. `'wasm-unsafe-eval'` lets PDF.js run its WebAssembly decoders, and does not allow ordinary `eval`; a test checks that the PDF.js files the page loads hold no `eval` or `new Function`.
- **Requests.** Changes must come from the page's own origin, JSON bodies are limited to 4 MB (1 MB from a sample) and uploads to 60 MB, and sign-in starts and returns (30 of each per address in 15 minutes, IPv6 addresses counted by /64), sample accounts and what a sample asks for are rate limited. No account can have more than its share of requests answered at once. The limits are kept in memory, so a restart resets them.
- **Uploads.** Typed by their first bytes, not by what the browser says; written under a `.part` name and renamed only once whole; named by the server, and served only to their own account.
- **Network.** Blank listens on `127.0.0.1` unless `HOST` says otherwise, and sits behind the tunnel, which provides HTTPS. The visitor's address from the tunnel (`cf-connecting-ip`) is trusted only on a connection from this machine. Blank calls Tidal, follows no redirects, and has no routes for other servers.
- **Accounts kept apart.** Every row and file belongs to one account, chosen from the session, never from the request, and another account's is answered 404. In the browser, what is kept is keyed by the account, and signing out removes it.
- **Deleting.** Deleted rows are written over in the database and their space given back, and a deleted account's files are removed. Backups made before then still hold them.
- **On the server.** The unit runs Blank as its own system user, able to write only to its data folder, with a cap on its memory; the data folders are mode 700, the database, `flow-key` and the files mode 600, and `/etc/blank.env` readable by root only.
- **Privacy.** Tidal is sent, besides the grant, the topic's name when a sitting starts the timer, the name of a subject added in Blank, and the cards sent to GetFlashed. When cards are drafted it is sent the topic's points, with its name and its subject's, and passes them to Anthropic only on the AI key the account saved in Tidal. Notes come from Notes, through Tidal, only when asked for in New topic. Signed-out visitors see a made-up sky, never any account's data, and a sample account sees only its own.

## Versioning

Blank follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html). The current version is **1.0.0**. Every release is recorded in [CHANGELOG.md](CHANGELOG.md), and each release's notes are in [`docs/release-notes/`](docs/release-notes/).

## Licence

Blank is released under the [MIT Licence](LICENSE): use it, change it and share it, as long as the copyright notice stays with it. The PDF.js files in `public/pdfjs/` and the packages it is built with keep their own licences.
