import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { pool } from '../src/db';

// These routes only serve files, so no tables are needed.
const app = createApp(pool);

afterAll(async () => {
  await pool.end();
});

describe('web UI', () => {
  it('redirects the home page to /ui/', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/ui/');
  });

  it('serves the page, its script and its styles', async () => {
    const page = await request(app).get('/ui/');
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.text).toContain('<title>URL Shortener</title>');

    expect((await request(app).get('/ui/app.js')).status).toBe(200);
    expect((await request(app).get('/ui/style.css')).status).toBe(200);
  });

  it('does not use inline scripts, which the security policy blocks', async () => {
    const page = await request(app).get('/ui/');
    expect(page.text).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(page.text).not.toMatch(/\son(click|submit|load)=/i);
  });
});
