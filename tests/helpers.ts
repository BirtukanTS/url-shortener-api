import type { Express } from 'express';
import request from 'supertest';

export const PASSWORD = 'correct-horse-battery';

export function bearer(token: string) {
  return { Authorization: `Bearer ${token}` };
}

export async function login(app: Express, email: string, password = PASSWORD) {
  const res = await request(app).post('/api/auth/login').send({ email, password }).expect(200);
  return {
    accessToken: res.body.accessToken as string,
    refreshToken: res.body.refreshToken as string,
    user: res.body.user as { id: string; email: string; role: string },
  };
}

/** Creates an account and logs in. Returns the tokens and the user. */
export async function registerAndLogin(app: Express, email = 'user@example.com', password = PASSWORD) {
  await request(app).post('/api/auth/register').send({ email, password }).expect(201);
  return login(app, email, password);
}
