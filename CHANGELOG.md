# Changelog

All notable changes to Blank are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- The sky has no edge. Each subject has its own region on a grid that widens as subjects are added, and new stars are placed as near the middle of their region as the spacing allows, so each constellation grows outwards from there and keeps a wide gap from the others. Stars stay further apart than before, two subjects' stars no longer mix, and a sky of 100 to 200 topics stays evenly spaced by growing rather than crowding.
- The sky page opens on the middle of a big sky rather than shrinking it to fit, and dragging shows the rest.

## [1.0.0] - 2026-12-21

The first stable version of Blank: a self-hosted active recall site for revising by blurting, in which every topic is a star that fades until it is tested again, and one of four study apps around Tidal, signing in through it.

### Added

#### Sittings

- Sittings of rounds that show the material, blank it out, take everything remembered, typed or on paper with an optional photo of the page, and mark each point as got or missed, with a whole slide or picture also half lit.
- Full rounds, rounds with the topic's headings as hints, and rounds on the points missed so far; only full rounds count towards the star.
- A *Go until* target of a full round at 70, 80, 90 or 100%, a reading timer, and a countdown for writing on paper.
- Marking from the keyboard: the arrows, Space or G, M and P, with Shift for a run.
- Sittings left open carried on for 12 hours, with the round under way and its draft kept in the browser through a reload, and finished by the server at their last activity after 12 hours without one.
- A *Still revising?* question after 25 minutes with nothing happening, and the screen kept on while reading and writing on paper.
- Cards for GetFlashed drafted from the points still missed, each editable, up to 200 at once.

#### The star life cycle

- Every topic a star, its life set by the best full round of each sitting and falling in a straight line over S days, where S starts at 8 and grows or shrinks with each sitting's first full round, between 5 and 180 days.
- Seven stages: Not lit yet, Shining, Cooling, Red giant, Dying, Supernova (for 2 days) and Remnant (fading over 21 days).
- Healing, first light and reigniting, with a moment at the end of each sitting showing what it did to the star, and a supernova moment on Tonight.

#### Tonight, the sky and topics

- Tonight: the stars that need you, the one to do next, the next exam, how much of the sky is still bright, this week's revising and the stars healed.
- The sky: a constellation for each subject, stars placed once and never moved, star and constellation cards, a key, and zooming, dragging, pinching and moving between stars with the keyboard.
- Topics, constellation by constellation, and a page for each topic with its star's life over 60 days, its sittings and the points most often missed, where its points can be tidied and the topic renamed or deleted.

#### Sources

- Topics from notes written in Blank (one point per line, with `#` headings as hints), from notes in Notes, from lecture slides as PDFs read in the browser (up to 400 pages, with slide titles, repeated footers and picture slides recognised), or from a subject's key facts.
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

- A dark, night-sky look, a tab bar on phones, wider pages on wide screens, and the system's setting for less motion respected.

#### Operations

- A Node server with no dependencies, keeping everything in one SQLite database through `node:sqlite`, and the uploads in a folder beside it.
- Settings from environment variables, with a one-line message and exit status 78 for a wrong one.
- A limit on each account's files, and a minimum of free disk space below which only the admin can save.
- Hourly sweeps of deleted and sample accounts, sittings left open and unused uploads.
- Databases from earlier builds brought up to date in place.
- A test suite on Node's own test runner, against a stand-in for Tidal.

#### Security

- Session tokens kept only as SHA-256 hashes, sign-in state in a signed cookie used once, and cookies with the `__Host-` prefix over HTTPS.
- Security headers and a Content Security Policy on every reply, and Strict-Transport-Security over HTTPS.
- Same-origin checks on every change, a size limit on every request, and rate limits on sign-in starts and sample accounts.
- Uploads checked by their first bytes, named by the server and served only to their own account.

[1.0.0]: docs/release-notes/v1.0.0.md
