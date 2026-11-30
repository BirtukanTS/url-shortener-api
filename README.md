# URL Shortener API

![CI](https://github.com/YOUR_USERNAME/url-shortener-api/actions/workflows/ci.yml/badge.svg)

A REST API with **user accounts** that creates short links, redirects visitors, and records click analytics.
Built with **Node.js, TypeScript, Express 5, PostgreSQL**, and tested with **Vitest + Supertest**.

**Live demo:** _add your deployed URL here_  |  **API docs:** `/docs` (Swagger UI)

## Features

- **Accounts and login:** register, log in, JWT access tokens, rotating refresh tokens, logout
- Every link has an owner; you can list, inspect and delete only **your** links (admins can manage any)
- Short links with a random 7-character base62 code, or a custom one, with optional expiry (expired links return `410 Gone`)
- Public redirect with click counting that never loses an increment under concurrency
- Analytics per link: total clicks, clicks per day (last 30 days), top referrers
- Paginated "my links" list using cursor (keyset) pagination
- Passwords hashed with scrypt, visitor IPs stored only as salted hashes
- Input validation with Zod and one consistent error format
- Rate limiting (stricter on login), security headers (Helmet), request logging (pino)
- OpenAPI documentation at `/docs` with an **Authorize** button for tokens
- A small **web UI** at `/ui/` (plain HTML, CSS and JavaScript) for registering, logging in, creating and managing links, and viewing stats
- Migrations, Docker, docker-compose, and GitHub Actions CI

## API

| Method | Path                      | Auth        | Description                                   |
| ------ | ------------------------- | ----------- | --------------------------------------------- |
| POST   | `/api/auth/register`      | none        | Create an account                             |
| POST   | `/api/auth/login`         | none        | Log in, get access + refresh tokens           |
| POST   | `/api/auth/refresh`       | none        | Swap a refresh token for a new token pair     |
| POST   | `/api/auth/logout`        | none        | Revoke a refresh token                        |
| GET    | `/api/auth/me`            | token       | The logged-in user                            |
| POST   | `/api/links`              | token       | Create a short link (you own it)              |
| GET    | `/api/links`              | token       | List your links (`?limit=20&cursor=...`)      |
| GET    | `/api/links/:code`        | none        | Link details                                  |
| GET    | `/api/links/:code/stats`  | owner/admin | Click analytics                               |
| DELETE | `/api/links/:code`        | owner/admin | Delete a link and its click history           |
| GET    | `/:code`                  | none        | Redirect (302) to the original URL            |
| GET    | `/health`                 | none        | Health check including database connectivity  |
| GET    | `/docs`                   | none        | Swagger UI                                    |
| GET    | `/ui/`                    | none        | The web UI (opening `/` redirects here)       |

Errors always look like this:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Invalid request", "details": [{ "path": "url", "message": "..." }] } }
```

### Who can do what

| Action | Needs an account? |
| --- | --- |
| Open a short link (`GET /:code`) | No, anyone can |
| View public link details | No |
| Register and log in | No |
| Create, list, view stats of, or delete links | **Yes**, and you can only manage your own (admins can manage any) |

Without a login token, protected endpoints return `401 Unauthorized`. With a token for a different user, they return `403 Forbidden`.

### Web UI

Start the server and open http://localhost:3000. It redirects to `/ui/`, where you can register, log in, create links, copy them, view stats and delete links.
The page is plain HTML, CSS and JavaScript in the `public/` folder and calls the same API. Open your browser's developer tools (F12), then the **Network** tab, to watch each request and its `Authorization` header.

### Example flow

```bash
# 1. Create an account and log in
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"sara@example.com","password":"correct-horse-battery"}'

curl -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"sara@example.com","password":"correct-horse-battery"}'
# copy the "accessToken" from the response

# 2. Use the token to create and manage links
TOKEN="paste-your-access-token-here"

curl -X POST http://localhost:3000/api/links \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"url":"https://example.com/a/very/long/path","customCode":"demo"}'

curl -i http://localhost:3000/demo                                          # public 302 redirect
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/links      # my links
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/links/demo/stats
```

In the Swagger page (`/docs`), log in through `POST /api/auth/login`, copy the `accessToken`, click **Authorize**, and paste it.

### Making an admin

Admins are created from the command line, never through the API, so nobody can promote themselves:

```bash
npm run make-admin -- sara@example.com
```

The user must log in again afterwards so their new token carries the admin role.

## Run it

### Option A: Docker (easiest)

```bash
docker compose up --build
```

The API is at http://localhost:3000 and the docs at http://localhost:3000/docs.
Change `JWT_SECRET` in `docker-compose.yml` first (generate one with `openssl rand -hex 32`).

### Option B: Local development

Requirements: Node.js 20 or newer, and PostgreSQL.

```bash
cp .env.example .env        # then edit the database URLs and password
npm install
npm run dev
```

Migrations run automatically when the server starts. You can also run them yourself with `npm run migrate`.
In development a fallback `JWT_SECRET` is used if you don't set one. In production the app refuses to start without a real one.

## Tests

```bash
npm test
```

Tests run against the database named in `TEST_DATABASE_URL` and wipe its tables, so never point it at real data.
Other checks: `npm run typecheck` and `npm run build`.

## Project structure

```
src/
  app.ts                   Express app factory (routes, middleware)
  server.ts                Entry point: migrate, listen, graceful shutdown
  config.ts                Environment variables validated with Zod
  db.ts, migrate.ts        Connection pool and a small migration runner
  routes/                  HTTP layer (auth, links, redirect)
  services/                All SQL and business logic (authService, linkService)
  middleware/              Auth check, error handling, rate limits, request logging
  lib/                     Code generator, password hashing, tokens, AppError
  scripts/makeAdmin.ts     Promote a user to admin from the command line
public/                    The web UI: index.html, style.css, app.js
migrations/                Plain SQL files, applied in order
tests/                     Unit and integration tests
```

## Design decisions (and what to say in interviews)

### Links and analytics
- **302, not 301.** A 301 is permanent, so browsers cache it and repeat visits never reach the server, which would break click counting.
- **Unique codes.** Random base62 from a cryptographically secure generator. The database `UNIQUE` constraint is the source of truth: on a collision the insert fails and the service retries (up to 5 times). Custom codes return `409`.
- **Atomic click counting.** `UPDATE ... SET click_count = click_count + 1 ... RETURNING` finds the URL and counts the click in one statement.
- **Cursor pagination.** "Links older than id X" stays fast on big tables and never skips or repeats rows when new ones are added, unlike `OFFSET`.

### Authentication and security
- **Authentication vs authorization.** The token proves who you are (401 if missing or invalid). The ownership check decides what you may do (403 if the link is not yours).
- **Password storage.** scrypt (a slow, memory-hard hash built into Node) with a unique random salt per password. Plain passwords are never stored or logged, and hashes are compared in constant time.
- **Access + refresh tokens.** The access token is a short-lived (15 minutes) signed JWT, checked without touching the database. The refresh token is a random opaque string stored only as a SHA-256 hash, so a database leak does not expose usable tokens.
- **Refresh-token rotation and reuse detection.** Every refresh token works once. If an already-used token appears again, it may be stolen, so all of that user's sessions are revoked.
- **Revoking JWTs.** A pure JWT cannot be revoked before it expires, which is why access tokens are short and logout revokes the refresh token.
- **Login hardening.** The same error for "unknown email" and "wrong password", a dummy hash check so timing does not reveal which emails exist, and a strict rate limit (10 per minute per IP) on auth endpoints. The JWT algorithm is pinned to HS256 to prevent algorithm-confusion attacks.
- **Admins** are made from the command line, not the API.
- **Frontend token storage.** The UI keeps tokens in `sessionStorage` (cleared when the tab closes). That is simple but readable by any script on the page, so the UI never inserts text as HTML, and the server sends a strict Content-Security-Policy. A production app would keep the refresh token in an `httpOnly` cookie.
- **One refresh at a time.** The UI refreshes an expired access token silently and retries once. Parallel refreshes are merged into one, because rotating refresh tokens would treat a second use as theft.
- **Known limits:** no email verification or password reset yet, and `register` reveals whether an email exists (a common trade-off for usability).

## Ideas to extend it

1. Email verification and password reset
2. `PATCH /api/links/:code` to edit or disable a link
3. Cache hot redirects in Redis (cache-aside) and measure the speed-up with a load test
4. Unique visitors and bot detection
5. Deploy to Render, Railway or Fly.io and add the live URL above

## License

MIT
