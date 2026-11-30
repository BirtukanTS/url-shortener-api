import type { Pool } from 'pg';
import { AppError } from '../lib/errors';
import { hashPassword, verifyPassword } from '../lib/password';
import { generateRefreshToken, hashToken, signAccessToken } from '../lib/tokens';
import { config } from '../config';
import type { Role } from '../types';

export interface User {
  id: string;
  email: string;
  role: Role;
  createdAt: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number; // seconds until the access token expires
}

interface UserRow {
  id: string;
  email: string;
  role: Role;
  created_at: Date;
}

const UNIQUE_VIOLATION = '23505';

function toUser(row: UserRow): User {
  return { id: row.id, email: row.email, role: row.role, createdAt: row.created_at.toISOString() };
}

// Used to keep login timing similar whether or not the email exists.
let dummyHash: Promise<string> | undefined;
function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword('not-a-real-password');
  return dummyHash;
}

export class AuthService {
  private readonly db: Pool;

  constructor(db: Pool) {
    this.db = db;
  }

  async register(email: string, password: string): Promise<User> {
    const passwordHash = await hashPassword(password);
    try {
      const { rows } = await this.db.query<UserRow>(
        `INSERT INTO users (email, password_hash)
         VALUES ($1, $2)
         RETURNING id, email, role, created_at`,
        [email, passwordHash],
      );
      return toUser(rows[0]);
    } catch (err) {
      if ((err as { code?: string }).code === UNIQUE_VIOLATION) {
        throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
      }
      throw err;
    }
  }

  async login(email: string, password: string): Promise<{ user: User; tokens: TokenPair }> {
    const { rows } = await this.db.query<UserRow & { password_hash: string }>(
      'SELECT id, email, role, created_at, password_hash FROM users WHERE lower(email) = lower($1)',
      [email],
    );
    const row = rows[0];

    // Always do the expensive hash check, even for unknown emails, so attackers
    // cannot discover which emails are registered by measuring response time.
    const valid = await verifyPassword(password, row ? row.password_hash : await getDummyHash());

    if (!row || !valid) {
      // The same message for "no such user" and "wrong password" on purpose.
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const user = toUser(row);
    return { user, tokens: await this.issueTokens(user) };
  }

  /**
   * Refresh-token rotation: every refresh token works exactly once. Using it returns a brand new
   * pair and revokes the old one. If an already-used token shows up again, someone may have stolen
   * it, so every session of that user is revoked.
   */
  async refresh(refreshToken: string): Promise<TokenPair> {
    const { rows } = await this.db.query<UserRow & { token_id: string; expires_at: Date; revoked_at: Date | null }>(
      `SELECT rt.id AS token_id, rt.expires_at, rt.revoked_at, u.id, u.email, u.role, u.created_at
         FROM refresh_tokens rt
         JOIN users u ON u.id = rt.user_id
        WHERE rt.token_hash = $1`,
      [hashToken(refreshToken)],
    );
    const row = rows[0];

    if (!row) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid');
    }

    if (row.revoked_at) {
      await this.db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [row.id]);
      throw new AppError(401, 'REFRESH_TOKEN_REUSED', 'Refresh token was already used. Please log in again.');
    }

    if (row.expires_at.getTime() <= Date.now()) {
      throw new AppError(401, 'REFRESH_TOKEN_EXPIRED', 'Refresh token has expired. Please log in again.');
    }

    // Revoke only if still active: protects against two simultaneous refreshes with the same token.
    const revoked = await this.db.query(
      'UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL',
      [row.token_id],
    );
    if (!revoked.rowCount) {
      throw new AppError(401, 'REFRESH_TOKEN_REUSED', 'Refresh token was already used. Please log in again.');
    }

    return this.issueTokens(toUser(row));
  }

  async logout(refreshToken: string): Promise<void> {
    await this.db.query(
      'UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL',
      [hashToken(refreshToken)],
    );
  }

  async getUser(id: string): Promise<User | null> {
    const { rows } = await this.db.query<UserRow>('SELECT id, email, role, created_at FROM users WHERE id = $1', [id]);
    return rows[0] ? toUser(rows[0]) : null;
  }

  private async issueTokens(user: User): Promise<TokenPair> {
    const refreshToken = generateRefreshToken();
    const expiresAt = new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

    await this.db.query('INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)', [
      user.id,
      hashToken(refreshToken),
      expiresAt,
    ]);

    return {
      accessToken: signAccessToken(user),
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
    };
  }
}
