# URL Shortener API

![CI](https://github.com/YOUR_USERNAME/url-shortener-api/actions/workflows/ci.yml/badge.svg)

A REST API that creates short links, redirects visitors, and records click analytics.
Built with **Node.js, TypeScript, Express 5, PostgreSQL**, and tested with **Vitest + Supertest**.

**Live demo:** _add your deployed URL here_  |  **API docs:** `/docs` (Swagger UI)

## Features

- Create short links with a random 7-character base62 code, or choose your own
- Optional expiry date (expired links return `410 Gone`)
- Redirect with click counting that never loses an increment under concurrency
- Analytics per link: total clicks, clicks per day (last 30 days), top referrers
- Visitor IPs are stored only as salted hashes
- Input validation with Zod and one consistent error format
- Rate limiting on link creation, security headers (Helmet), request logging (pino)
- OpenAPI documentation served at `/docs`
- Migrations, Docker, docker-compose, and GitHub Actions CI

## API

| Method | Path                      | Description                                  |
| ------ | ------------------------- | -------------------------------------------- |
| POST   | `/api/links`              | Create a short link                          |
| GET    | `/api/links/:code`        | Link details                                 |
| GET    | `/api/links/:code/stats`  | Click analytics                              |
| DELETE | `/api/links/:code`        | Delete a link and its click history          |
| GET    | `/:code`                  | Redirect (302) to the original URL           |
| GET    | `/health`                 | Health check including database connectivity |
| GET    | `/docs`                   | Swagger UI                                   |

Errors always look like this:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Invalid request", "details": [{ "path": "url", "message": "..." }] } }
```

### Example

```bash
curl -X POST http://localhost:3000/api/links \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com/a/very/long/path","customCode":"demo","expiresAt":"2030-01-01T00:00:00Z"}'

curl -i http://localhost:3000/demo            # 302 redirect
curl http://localhost:3000/api/links/demo/stats
```

## Run it

### Option A: Docker (easiest)

```bash
docker compose up --build
```

The API is at http://localhost:3000 and the docs at http://localhost:3000/docs.

### Option B: Local development

Requirements: Node.js 20 or newer, and PostgreSQL (for example the `db` service from docker-compose).

```bash
cp .env.example .env
docker compose up -d db                                  # start only PostgreSQL
docker compose exec db createdb -U postgres urlshortener_test   # database for tests
npm install
npm run dev
```

Migrations run automatically when the server starts. You can also run them yourself with `npm run migrate`.

## Tests

```bash
npm test
```

Tests run against the database named in `TEST_DATABASE_URL` and wipe its tables, so never point it at real data.
Other checks: `npm run typecheck` and `npm run build`.

## Project structure

```
src/
  app.ts                 Express app factory (routes, middleware)
  server.ts              Entry point: migrate, listen, graceful shutdown
  config.ts              Environment variables validated with Zod
  db.ts, migrate.ts      Connection pool and a small migration runner
  routes/                HTTP layer (links API, redirect)
  services/linkService.ts  All SQL and business logic
  middleware/            Error handling, rate limit, request logging
  lib/                   Code generator, AppError
migrations/              Plain SQL files, applied in order
tests/                   Unit and integration tests
```

## Design decisions (and what to say in interviews)

- **302, not 301.** A 301 is permanent, so browsers cache it and repeat visits never reach the server, which would break click counting. The trade-off is slightly more server traffic.
- **Unique codes.** Codes are random base62 from a cryptographically secure generator. The database `UNIQUE` constraint is the source of truth: on a collision the insert fails and the service retries with a new code (up to 5 times). Custom codes return `409` instead of retrying.
- **Atomic click counting.** `UPDATE ... SET click_count = click_count + 1 ... RETURNING` finds the URL and counts the click in one statement, so two simultaneous visitors cannot overwrite each other.
- **Indexing.** `links.code` has a unique index (every redirect looks up by code). `clicks (link_id, clicked_at)` supports the analytics queries.
- **Analytics off the hot path.** The detailed click row is written after the redirect is sent, so a slow insert never delays the visitor.
- **Privacy.** Only a salted SHA-256 hash of the IP is stored.
- **Validation at the edge.** Only `http`/`https` URLs are accepted, which blocks `javascript:` and `file:` links.
- **Consistent errors.** One error shape, correct status codes: 400 invalid input, 404 unknown, 409 duplicate, 410 expired, 429 rate limited.

## Ideas to extend it (great for your portfolio)

1. Cache hot redirects in Redis (cache-aside) and measure the speed-up with a load test
2. Add user accounts with JWT so each user manages their own links
3. Add QR code generation for each link
4. Detect bots and count unique visitors
5. Deploy to Render, Railway or Fly.io and add the live URL above

## License

MIT
