import rateLimit from 'express-rate-limit';
import { config } from '../config';

/** Limits link creation per IP: 30 requests per minute. */
export const createLinkLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => config.NODE_ENV === 'test',
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests, please slow down' } },
});

/** Much stricter for register/login/refresh: 10 per minute per IP slows down password guessing. */
export const authLimiter = rateLimit({
  windowMs: 60_000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => config.NODE_ENV === 'test',
  message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts, please try again in a minute' } },
});
