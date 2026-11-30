import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { pool } from '../src/db';
import { migrate } from '../src/migrate';
import { bearer, login, registerAndLogin } from './helpers';

const app = createApp(pool);
let token: string;

beforeAll(async () => {
  await migrate(pool);
});

beforeEach(async () => {
  await pool.query('TRUNCATE refresh_tokens, clicks, links, users RESTART IDENTITY CASCADE');
  ({ accessToken: token } = await registerAndLogin(app, 'owner@example.com'));
});

afterAll(async () => {
  await pool.end();
});

function createLink(body: Record<string, unknown> = { url: 'https://example.com/page' }, authToken = token) {
  return request(app).post('/api/links').set(bearer(authToken)).send(body);
}

describe('GET /health', () => {
  it('reports ok when the database is reachable', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('POST /api/links', () => {
  it('requires a login', async () => {
    const res = await request(app).post('/api/links').send({ url: 'https://example.com' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('creates a link with a generated code', async () => {
    const res = await createLink();
    expect(res.status).toBe(201);
    expect(res.body.code).toMatch(/^[0-9A-Za-z]{7}$/);
    expect(res.body.shortUrl.endsWith(`/${res.body.code}`)).toBe(true);
    expect(res.body.originalUrl).toBe('https://example.com/page');
    expect(res.body.clickCount).toBe(0);
  });

  it('makes the logged-in user the owner', async () => {
    const { body } = await createLink();
    const { rows } = await pool.query(
      `SELECT u.email FROM links l JOIN users u ON u.id = l.user_id WHERE l.code = $1`,
      [body.code],
    );
    expect(rows[0].email).toBe('owner@example.com');
  });

  it('accepts a custom code and rejects a duplicate with 409', async () => {
    const first = await createLink({ url: 'https://example.com', customCode: 'my-link' });
    expect(first.status).toBe(201);
    expect(first.body.code).toBe('my-link');

    const second = await createLink({ url: 'https://example.org', customCode: 'my-link' });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('CODE_TAKEN');
  });

  it('rejects URLs that are not http or https', async () => {
    const res = await createLink({ url: 'javascript:alert(1)' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a missing url', async () => {
    const res = await createLink({});
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('url');
  });

  it('rejects reserved and malformed custom codes', async () => {
    expect((await createLink({ url: 'https://example.com', customCode: 'api' })).status).toBe(400);
    expect((await createLink({ url: 'https://example.com', customCode: 'a b' })).status).toBe(400);
  });

  it('rejects an expiry date in the past', async () => {
    const res = await createLink({ url: 'https://example.com', expiresAt: '2020-01-01T00:00:00Z' });
    expect(res.status).toBe(400);
  });

  it('rejects malformed JSON', async () => {
    const res = await request(app)
      .post('/api/links')
      .set(bearer(token))
      .set('Content-Type', 'application/json')
      .send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });
});

describe('GET /api/links (my links)', () => {
  it('requires a login', async () => {
    const res = await request(app).get('/api/links');
    expect(res.status).toBe(401);
  });

  it('lists only my links, newest first, with cursor pagination', async () => {
    const a = await createLink({ url: 'https://example.com/1' });
    const b = await createLink({ url: 'https://example.com/2' });
    const c = await createLink({ url: 'https://example.com/3' });

    // Another user's link must never show up in my list.
    const other = await registerAndLogin(app, 'other@example.com');
    await createLink({ url: 'https://example.com/other' }, other.accessToken);

    const page1 = await request(app).get('/api/links?limit=2').set(bearer(token));
    expect(page1.status).toBe(200);
    expect(page1.body.items.map((l: { code: string }) => l.code)).toEqual([c.body.code, b.body.code]);
    expect(page1.body.nextCursor).not.toBeNull();

    const page2 = await request(app).get(`/api/links?limit=2&cursor=${page1.body.nextCursor}`).set(bearer(token));
    expect(page2.body.items.map((l: { code: string }) => l.code)).toEqual([a.body.code]);
    expect(page2.body.nextCursor).toBeNull();
  });

  it('rejects an invalid limit or cursor', async () => {
    expect((await request(app).get('/api/links?limit=0').set(bearer(token))).status).toBe(400);
    expect((await request(app).get('/api/links?limit=1000').set(bearer(token))).status).toBe(400);
    expect((await request(app).get('/api/links?cursor=abc').set(bearer(token))).status).toBe(400);
  });
});

describe('GET /:code (redirect)', () => {
  it('redirects with 302 and counts the click, without needing a login', async () => {
    const { body } = await createLink({ url: 'https://example.com/target' });

    const res = await request(app).get(`/${body.code}`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('https://example.com/target');

    await request(app).get(`/${body.code}`);

    const details = await request(app).get(`/api/links/${body.code}`);
    expect(details.body.clickCount).toBe(2);
  });

  it('returns 404 for an unknown code', async () => {
    const res = await request(app).get('/doesnotexist');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('returns 410 for an expired link and does not count it', async () => {
    await pool.query(
      `INSERT INTO links (code, original_url, expires_at)
       VALUES ('old1', 'https://example.com', now() - interval '1 hour')`,
    );
    const res = await request(app).get('/old1');
    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('EXPIRED');

    const { rows } = await pool.query("SELECT click_count FROM links WHERE code = 'old1'");
    expect(Number(rows[0].click_count)).toBe(0);
  });
});

describe('GET /api/links/:code/stats', () => {
  it('returns totals, daily clicks and top referrers to the owner', async () => {
    const { body } = await createLink();

    await request(app).get(`/${body.code}`).set('Referer', 'https://news.example.org/post/1');
    await request(app).get(`/${body.code}`);

    // Click rows are written in the background, so wait until they appear.
    await vi.waitFor(
      async () => {
        const res = await request(app).get(`/api/links/${body.code}/stats`).set(bearer(token));
        expect(res.status).toBe(200);
        expect(res.body.totalClicks).toBe(2);
        expect(res.body.clicksByDay.reduce((sum: number, d: { clicks: number }) => sum + d.clicks, 0)).toBe(2);
        expect(res.body.topReferrers).toEqual(
          expect.arrayContaining([
            { referrer: 'news.example.org', clicks: 1 },
            { referrer: 'direct', clicks: 1 },
          ]),
        );
      },
      { timeout: 3000, interval: 50 },
    );
  });

  it('requires a login (401) and refuses other users (403)', async () => {
    const { body } = await createLink();

    const anonymous = await request(app).get(`/api/links/${body.code}/stats`);
    expect(anonymous.status).toBe(401);

    const stranger = await registerAndLogin(app, 'stranger@example.com');
    const forbidden = await request(app).get(`/api/links/${body.code}/stats`).set(bearer(stranger.accessToken));
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');
  });

  it('returns 404 for an unknown code', async () => {
    const res = await request(app).get('/api/links/nope/stats').set(bearer(token));
    expect(res.status).toBe(404);
  });
});

describe('DELETE /api/links/:code', () => {
  it('lets the owner delete the link, then returns 404', async () => {
    const { body } = await createLink();

    const del = await request(app).delete(`/api/links/${body.code}`).set(bearer(token));
    expect(del.status).toBe(204);

    const again = await request(app).delete(`/api/links/${body.code}`).set(bearer(token));
    expect(again.status).toBe(404);

    const redirect = await request(app).get(`/${body.code}`);
    expect(redirect.status).toBe(404);
  });

  it('requires a login and refuses other users', async () => {
    const { body } = await createLink();

    expect((await request(app).delete(`/api/links/${body.code}`)).status).toBe(401);

    const stranger = await registerAndLogin(app, 'stranger@example.com');
    const forbidden = await request(app).delete(`/api/links/${body.code}`).set(bearer(stranger.accessToken));
    expect(forbidden.status).toBe(403);

    // The link is still there.
    expect((await request(app).get(`/${body.code}`)).status).toBe(302);
  });

  it('lets an admin delete anyone\'s link', async () => {
    const { body } = await createLink();

    await registerAndLogin(app, 'admin@example.com');
    await pool.query("UPDATE users SET role = 'admin' WHERE email = 'admin@example.com'");
    const admin = await login(app, 'admin@example.com'); // log in again so the token carries the new role

    const del = await request(app).delete(`/api/links/${body.code}`).set(bearer(admin.accessToken));
    expect(del.status).toBe(204);
  });
});
