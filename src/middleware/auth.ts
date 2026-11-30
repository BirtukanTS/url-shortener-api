import type { Request, RequestHandler } from 'express';
import { AppError } from '../lib/errors';
import { verifyAccessToken } from '../lib/tokens';
import type { Role } from '../types';

export interface AuthContext {
  userId: string;
  role: Role;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

/** Requires a valid "Authorization: Bearer <token>" header. Sets req.auth for later handlers. */
export const requireAuth: RequestHandler = (req, _res, next) => {
  const [scheme, token] = req.get('authorization')?.split(' ') ?? [];

  if (scheme?.toLowerCase() !== 'bearer' || !token) {
    throw new AppError(401, 'UNAUTHORIZED', 'Missing or malformed Authorization header');
  }

  try {
    const claims = verifyAccessToken(token);
    req.auth = { userId: claims.userId, role: claims.role };
  } catch {
    throw new AppError(401, 'INVALID_TOKEN', 'Token is invalid or expired');
  }

  next();
};

/** Use inside handlers that sit behind requireAuth. */
export function getAuth(req: Request): AuthContext {
  if (!req.auth) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.auth;
}
