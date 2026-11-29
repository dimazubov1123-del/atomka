# Shared API (server.js)

The API is implemented in the existing Express backend. It uses PostgreSQL and creates its tables automatically on startup.

## Required server environment
- `DATABASE_URL` — PostgreSQL connection string.
- `ADMIN_KEY` — long random secret used only by the administration panel/server requests. Never put it in public HTML or JavaScript.
- `PORT` — supplied by the hosting provider.
- `OPENAI_API_KEY` — only required for the existing AI staff dialogue endpoints.
- `OPENAI_MODEL` — optional; defaults to `gpt-5.5`.

## Endpoints
- `POST /api/shared/register` — create a player account; new accounts have status `pending`.
- `POST /api/shared/login` — login and receive a bearer session token (30 days).
- `GET /api/shared/me` — authenticated player profile, latest assignment and exam history.
- `POST /api/shared/profile` — authenticated player profile update.
- `GET /api/shared/admin/players` — admin list; header `X-Admin-Key`.
- `POST /api/shared/admin/assign` — admin assignment; `playerId`, `unitId` (1–3), `position`, optional `shift`, `department`.
- `POST /api/shared/admin/exam` — admin exam assignment; `playerId`, `examType` (`combined`, `theory`, `situational`).
- `POST /api/shared/exams/:id/attempt` — authenticated attempt result.
- `GET /api/shared/world` — shared world clock/state.
- `POST /api/shared/admin/world` — admin world update; header `X-Admin-Key`.

Player requests use `Authorization: Bearer <token>`. Registration and login are rate-limited by the general API limiter. Passwords are stored as salted scrypt hashes; session tokens are stored as SHA-256 hashes.

## Important
The API code is committed but is not yet online. GitHub Pages cannot run Express or PostgreSQL. Deploy this existing `server.js` to a Node.js host and attach a PostgreSQL database, then set `window.ATOMKA_API_URL` in `api-config.js` to the server URL. No Railway is required. Do not expose `ADMIN_KEY`, database credentials, or AI keys to the browser.

The current browser exam UI still uses its existing local browser storage until the frontend is connected to these endpoints. Do not treat its results as shared yet.
