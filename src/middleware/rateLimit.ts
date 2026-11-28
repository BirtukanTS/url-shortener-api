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
