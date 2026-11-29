# Atomka shared data store

This directory defines the initial shared data format for the Atomka RP game.

## Collections
- `players.json` — player account/profile records (empty template only; do not put real personal data in this public repository).
- `assignments.json` — administration-issued unit, shift and position assignments.
- `exams.json` — exam assignments and results.
- `units.json` — station units 1, 2 and 3 only.
- `world.json` — shared station clock and world-state metadata.

## Important deployment limitation
GitHub Pages serves static files. It cannot safely accept writes from players' browsers. These JSON files are versioned seed/schema files, not a live multi-user database yet. Do not put a GitHub access token in browser code. To make changes shared between players, the game needs an authenticated server API that reads/writes storage. The existing `server.js` already contains a PostgreSQL connection path; the next integration step is to connect player profiles, assignments and exam history to that API and deploy it to a non-Railway host.

The repository is currently public, so these files intentionally contain no player names, credentials, exam answers or personal records.
