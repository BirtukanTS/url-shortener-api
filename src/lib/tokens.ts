import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import type { Role } from '../types';

export interface AccessClaims {
  userId: string;
  role: Role;
}

/** Short-lived, signed token that proves who the caller is. Not stored anywhere. */
export function signAccessToken(user: { id: string; role: Role }): string {
  return jwt.sign({ role: user.role }, config.JWT_SECRET, {
    algorithm: 'HS256',
    subject: user.id,
    expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
  });
}

export function verifyAccessToken(token: string): AccessClaims {
  // Pinning the algorithm list blocks "algorithm confusion" attacks.
  const payload = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] });
  if (typeof payload === 'string' || !payload.sub || (payload.role !== 'user' && payload.role !== 'admin')) {
    throw new Error('Invalid token payload');
  }
  return { userId: payload.sub, role: payload.role };
}

/** Long-lived random token. It is opaque (no data inside) and stored only as a hash. */
export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
