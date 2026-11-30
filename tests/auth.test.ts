import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { config } from '../src/config';
import { pool } from '../src/db';
import { migrate } from '../src/migrate';
import { bearer, login, PASSWORD, registerAndLogin } from './helpers';

const app = createApp(pool);

beforeAll(async () => {
  await migrate(pool);
});

beforeEach(async () => {
  await pool.query('TRUNCATE refresh_tokens, clicks, links, users RESTART IDENTITY CASCADE');
});

afterAll(async () => {
  await pool.end();
});

describe('POST /api/auth/register', () => {
  it('creates an account, normalises the email and never returns the password', async () => {
    const res = await request(app).post('/api/auth/register').send({ email: '  Sara@Example.COM ', password: PASSWORD });
    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe('sara@example.com');
    expect(res.body.user.role).toBe('user');
    expect(JSON.stringify(res.body)).not.toContain(PASSWORD);
    expect(JSON.stringify(res.body)).not.toContain('password');
  });

  it('stores only a hash of the password', async () => {
    await request(app).post('/api/auth/register').send({ email: 'a@example.com', password: PASSWORD });
    const { rows } = await pool.query('SELECT password_hash FROM users');
    expect(rows[0].password_hash).not.toContain(PASSWORD);
    expect(rows[0].password_hash.startsWith('scrypt$')).toBe(true);
  });

  it('rejects a duplicate email, ignoring upper/lower case', async () => {
    await request(app).post('/api/auth/register').send({ email: 'a@example.com', password: PASSWORD }).expect(201);
    const res = await request(app).post('/api/auth/register').send({ email: 'A@EXAMPLE.com', password: PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('rejects weak passwords and invalid emails', async () => {
    const weak = await request(app).post('/api/auth/register').send({ email: 'a@example.com', password: 'short' });
    expect(weak.status).toBe(400);
    const bad = await request(app).post('/api/auth/register').send({ email: 'not-an-email', password: PASSWORD });
    expect(bad.status).toBe(400);
  });
});

describe('POST /api/auth/login', () => {
  it('returns an access token and a refresh token', async () => {
    const { accessToken, refreshToken, user } = await registerAndLogin(app, 'a@example.com');
    expect(accessToken.split('.')).toHaveLength(3); // a JWT has three parts
    expect(refreshToken.length).toBeGreaterThan(20);
    expect(user.email).toBe('a@example.com');
  });

  it('gives the same error for a wrong password and an unknown email', async () => {
    await request(app).post('/api/auth/register').send({ email: 'a@example.com', password: PASSWORD }).expect(201);

    const wrongPassword = await request(app).post('/api/auth/login').send({ email: 'a@example.com', password: 'wrong-password-123' });
    const unknownEmail = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: PASSWORD });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
  });
});

describe('GET /api/auth/me', () => {
  it('returns the logged-in user', async () => {
    const { accessToken } = await registerAndLogin(app, 'a@example.com');
    const res = await request(app).get('/api/auth/me').set(bearer(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('a@example.com');
  });

  it('rejects a missing, garbage or wrongly signed token', async () => {
    const missing = await request(app).get('/api/auth/me');
    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe('UNAUTHORIZED');

    const garbage = await request(app).get('/api/auth/me').set(bearer('not.a.token'));
    expect(garbage.status).toBe(401);
    expect(garbage.body.error.code).toBe('INVALID_TOKEN');

    const forged = jwt.sign({ role: 'admin' }, 'some-other-secret-that-is-long-enough-123', { subject: '1' });
    const wrongSecret = await request(app).get('/api/auth/me').set(bearer(forged));
    expect(wrongSecret.status).toBe(401);
  });

  it('rejects an expired token', async () => {
    const { accessToken } = await registerAndLogin(app, 'a@example.com');
    const { sub } = jwt.decode(accessToken) as { sub: string };
    const expired = jwt.sign(
      { role: 'user', exp: Math.floor(Date.now() / 1000) - 60 },
      config.JWT_SECRET,
      { subject: sub },
    );
    const res = await request(app).get('/api/auth/me').set(bearer(expired));
    expect(res.status).toBe(401);
  });
});

describe('POST /api/auth/refresh (token rotation)', () => {
  it('returns a new token pair and invalidates the old refresh token', async () => {
    const first = await registerAndLogin(app, 'a@example.com');

    const refreshed = await request(app).post('/api/auth/refresh').send({ refreshToken: first.refreshToken });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.refreshToken).not.toBe(first.refreshToken);

    const me = await request(app).get('/api/auth/me').set(bearer(refreshed.body.accessToken));
    expect(me.status).toBe(200);
  });

  it('treats a reused refresh token as theft and revokes the whole session', async () => {
    const first = await registerAndLogin(app, 'a@example.com');

    const second = await request(app).post('/api/auth/refresh').send({ refreshToken: first.refreshToken }).expect(200);

    // Someone replays the old token...
    const replay = await request(app).post('/api/auth/refresh').send({ refreshToken: first.refreshToken });
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    // ...so even the legitimate new token no longer works.
    const afterTheft = await request(app).post('/api/auth/refresh').send({ refreshToken: second.body.refreshToken });
    expect(afterTheft.status).toBe(401);
  });

  it('rejects an unknown refresh token', async () => {
    const res = await request(app).post('/api/auth/refresh').send({ refreshToken: 'made-up-token' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_REFRESH_TOKEN');
  });
});

describe('POST /api/auth/logout', () => {
  it('revokes the refresh token', async () => {
    const { refreshToken } = await registerAndLogin(app, 'a@example.com');

    await request(app).post('/api/auth/logout').send({ refreshToken }).expect(204);

    const res = await request(app).post('/api/auth/refresh').send({ refreshToken });
    expect(res.status).toBe(401);
  });

  it('can log in again after logging out', async () => {
    const { refreshToken } = await registerAndLogin(app, 'a@example.com');
    await request(app).post('/api/auth/logout').send({ refreshToken }).expect(204);
    const again = await login(app, 'a@example.com');
    expect(again.accessToken).toBeTruthy();
  });
});
