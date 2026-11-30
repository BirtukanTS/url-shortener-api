import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../lib/errors';
import { getAuth, requireAuth } from '../middleware/auth';
import { authLimiter } from '../middleware/rateLimit';
import type { AuthService } from '../services/authService';

const emailSchema = z
  .string({ required_error: 'email is required' })
  .trim()
  .toLowerCase()
  .email('email must be a valid email address')
  .max(254);

const registerSchema = z.object({
  email: emailSchema,
  password: z
    .string({ required_error: 'password is required' })
    .min(8, 'password must be at least 8 characters')
    .max(128, 'password must be at most 128 characters'),
});

const loginSchema = z.object({
  email: emailSchema,
  password: z.string({ required_error: 'password is required' }).min(1).max(128),
});

const tokenSchema = z.object({
  refreshToken: z.string({ required_error: 'refreshToken is required' }).min(1).max(512),
});

export function authRouter(auth: AuthService): Router {
  const router = Router();

  // Create an account
  router.post('/register', authLimiter, async (req, res) => {
    const { email, password } = registerSchema.parse(req.body);
    const user = await auth.register(email, password);
    res.status(201).json({ user });
  });

  // Log in: returns a short-lived access token and a long-lived refresh token
  router.post('/login', authLimiter, async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const { user, tokens } = await auth.login(email, password);
    res.json({ user, ...tokens });
  });

  // Exchange a refresh token for a new pair (the old refresh token stops working)
  router.post('/refresh', authLimiter, async (req, res) => {
    const { refreshToken } = tokenSchema.parse(req.body);
    res.json(await auth.refresh(refreshToken));
  });

  // Log out: revokes the refresh token
  router.post('/logout', async (req, res) => {
    const { refreshToken } = tokenSchema.parse(req.body);
    await auth.logout(refreshToken);
    res.status(204).send();
  });

  // Who am I?
  router.get('/me', requireAuth, async (req, res) => {
    const user = await auth.getUser(getAuth(req).userId);
    if (!user) throw new AppError(401, 'UNAUTHORIZED', 'Account no longer exists');
    res.json({ user });
  });

  return router;
}
