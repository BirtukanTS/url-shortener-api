import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { pool } from '../src/db';
import { migrate } from '../src/migrate';

const app = createApp(pool);

beforeAll(async () => {
  await migrate(pool);
});

beforeEach(async () => {
  await pool.query('TRUNCATE clicks, links RESTART IDENTITY CASCADE');
});

afterAll(async () => {
  await pool.end();
});

async function createLink(body: Record<string, unknown> = { url: 'https://example.com/page' }) {
  return request(app).post('/api/links').send(body);
}

describe('GET /health', () => {
  it('reports ok when the database is reachable', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('POST /api/links', () => {
  it('creates a link with a generated code', async () => {
    const res = await createLink();
    expect(res.status).toBe(201);
    expect(res.body.code).toMatch(/^[0-9A-Za-z]{7}$/);
    expect(res.body.shortUrl.endsWith(`/${res.body.code}`)).toBe(true);
    expect(res.body.originalUrl).toBe('https://example.com/page');
    expect(res.body.clickCount).toBe(0);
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
    const res = await request(app).post('/api/links').set('Content-Type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });
});

describe('GET /:code (redirect)', () => {
  it('redirects with 302 and counts the click', async () => {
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
  it('returns totals, daily clicks and top referrers', async () => {
    const { body } = await createLink();

    await request(app).get(`/${body.code}`).set('Referer', 'https://news.example.org/post/1');
    await request(app).get(`/${body.code}`);

    // Click rows are written in the background, so wait until they appear.
    await vi.waitFor(
      async () => {
        const res = await request(app).get(`/api/links/${body.code}/stats`);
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

  it('returns 404 for an unknown code', async () => {
    const res = await request(app).get('/api/links/nope/stats');
    expect(res.status).toBe(404);
  });
});

describe('DELETE /api/links/:code', () => {
  it('deletes the link, then returns 404', async () => {
    const { body } = await createLink();

    const del = await request(app).delete(`/api/links/${body.code}`);
    expect(del.status).toBe(204);

    const again = await request(app).delete(`/api/links/${body.code}`);
    expect(again.status).toBe(404);

    const redirect = await request(app).get(`/${body.code}`);
    expect(redirect.status).toBe(404);
  });
});
