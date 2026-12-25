# Changelog

All notable changes to Blank are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-25

The first stable version of Blank: a self-hosted active recall site for revising by blurting, in which every topic is a star that fades until it is tested again, and one of four study apps around Tidal, signing in through it.

### Added

#### Sittings

- Sittings of rounds that show the material, blank it out, take everything remembered, typed or on paper with an optional photo of the page, and mark each point as got or missed, with a whole slide or picture also half lit.
- A topic tested before starts on the blank page, from memory, with *Read it first* there until something is written.
- Full rounds, rounds with the topic's headings as hints, and rounds on the points missed so far; only full rounds count towards the star.
- A *Go until* target of a full round at 70, 80, 90 or 100%, a reading timer, and a countdown for writing on paper.
- Marking from the keyboard: the arrows, Space or G, M and P, with Shift for a run.
- Sittings left open carried on for 12 hours, and finished by the server at their last activity after 12 hours without one. The round under way is kept in the browser until it is saved, and one left half done comes back when the topic is next started.
- A *Still revising?* question after 25 minutes with nothing happening, and the screen kept on while reading and writing on paper.
- Cards for GetFlashed drafted from the points still missed, up to 200 at once: questions and answers written by AI on the account's own key in Tidal, or, with no key, the points' own lines to finish. Each can be edited or left out before any is sent.

#### The star life cycle

- Every topic a star, its life set by the best full round of each sitting and falling in a straight line over S days, where S starts at 8 and grows or shrinks with each sitting's first full round, between 5 and 180 days, and grows only when that round was from memory.
- Seven stages: Not lit yet, Shining, Cooling, Red giant, Dying, Supernova (for 2 days) and Remnant (fading over 21 days).
- Healing, first light and reigniting, with a moment at the end of each sitting showing what it did to the star, and a supernova moment on Tonight.

#### Tonight, the sky and topics

- Tonight: a window that fills itself with the stars there are and widens as topics are added, the stars that need you, the one to do next, the next exam, how much of the sky is still bright, this week's revising and the stars healed.
- Exams first: in the two weeks before an exam its subject's stars lead what to do next, on Tonight, in the sky and at the end of a sitting, until they are all bright.
- The sky: a constellation for each subject on a sky with no edge, which grows as subjects and topics are added and keeps constellations well apart; stars placed once and never moved, star and constellation cards, a key, and zooming, dragging, pinching and moving between stars with the keyboard.
- Topics, constellation by constellation, and a page for each topic with its star's life over 60 days, its sittings and the points most often missed, where its points can be tidied and the topic renamed or deleted.
- Looking back at a past sitting from its topic's page: what was written in each round, or the photo of the page, beside the points missed and got.

#### Sources

- Topics from notes written in Blank (one point per line, with `#` headings as hints, kept in the browser while they are written), from notes in Notes, from lecture slides as PDFs read in the browser (up to 400 pages, with slide titles, repeated footers and picture slides recognised), or from a subject's key facts.
- A topic for each heading of a note, up to 100 added at once, each named after its heading and leaving out those the subject already has.
- Points made from sentences, list items, pictures and whole slides, with headings and slide titles as hints.
- Copies of notes from Notes that can be refreshed, with the old content kept for the topics made from it.

#### Tidal

- Sign-in through Tidal (with Google when Tidal offers it), using PKCE and a per-account grant, with no passwords in Blank.
- New accounts approved in Tidal, with a waiting card until then, and access ended in Blank when Tidal ends it.
- Subjects and exams read from Tidal, subjects added in Tidal from New topic, and subjects removed in Tidal keeping their stars.
- Tidal's study timer started for each sitting, with activity passed on so that its auto-pause leaves the sitting running, and stopped at the finish only while it is still Blank's own.
- Notes from Notes and cards to GetFlashed, both through Tidal, and *Test me on this* links from Notes opening New topic with the note chosen.
- A deleted account's data removed seven days after Tidal deletes it.

#### Accounts and the preview

- A made-up sky on the front page for signed-out visitors, never any account's data.
- Sample accounts with a made-up sky of their own, when the server runs with `BLANK_PREVIEW=1`, rate limited and removed after a day.

#### Interface

- A dark, night-sky look, a tab bar on phones, writing that fits above a phone's keyboard, wider pages on wide screens, an icon and a window of its own when added to the home screen, and the system's setting for less motion respected.

#### Operations

- A Node server with no dependencies, keeping everything in one SQLite database through `node:sqlite`, and the uploads in a folder beside it.
- Settings from environment variables, with a one-line message and exit status 78 for a wrong one.
- A limit on each account's files, and a minimum of free disk space below which only the admin can save.
- Hourly sweeps of deleted and sample accounts, sittings left open and unused uploads, and the space of deleted rows given back to the disk.
- A test suite on Node's own test runner, against a stand-in for Tidal.

#### Security

- Session tokens kept only as SHA-256 hashes, a sign-in state that works once, in a signed cookie, and cookies with the `__Host-` prefix over HTTPS.
- Security headers and a Content Security Policy on every reply, and Strict-Transport-Security over HTTPS.
- Same-origin checks on every change, a size and a time limit on every request, rate limits on signing in and on sample accounts, and a cap on the requests any one account has answered at once.
- Deleted rows written over in the database.
- Uploads checked by their first bytes, named by the server and served only to their own account.

[1.0.0]: docs/release-notes/v1.0.0.md
