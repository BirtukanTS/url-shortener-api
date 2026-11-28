import type { Pool } from 'pg';
import { generateCode } from '../lib/code';
import { AppError } from '../lib/errors';

export interface Link {
  code: string;
  originalUrl: string;
  createdAt: string;
  expiresAt: string | null;
  clickCount: number;
}

export interface LinkStats {
  code: string;
  originalUrl: string;
  createdAt: string;
  expiresAt: string | null;
  totalClicks: number;
  clicksByDay: { date: string; clicks: number }[];
  topReferrers: { referrer: string; clicks: number }[];
}

export type ResolveResult =
  | { status: 'ok'; linkId: string; url: string }
  | { status: 'not_found' }
  | { status: 'expired' };

export interface ClickInfo {
  referrer: string | null;
  userAgent: string | null;
  ipHash: string | null;
}

interface LinkRow {
  code: string;
  original_url: string;
  created_at: Date;
  expires_at: Date | null;
  click_count: string; // BIGINT comes back from pg as a string
}

const LINK_COLUMNS = 'code, original_url, created_at, expires_at, click_count';

function toLink(row: LinkRow): Link {
  return {
    code: row.code,
    originalUrl: row.original_url,
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at ? row.expires_at.toISOString() : null,
    clickCount: Number(row.click_count),
  };
}

const UNIQUE_VIOLATION = '23505';
const MAX_CODE_ATTEMPTS = 5;

export class LinkService {
  private readonly db: Pool;

  constructor(db: Pool) {
    this.db = db;
  }

  async create(input: { url: string; customCode?: string; expiresAt?: Date }): Promise<Link> {
    const attempts = input.customCode ? 1 : MAX_CODE_ATTEMPTS;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const code = input.customCode ?? generateCode();
      try {
        const { rows } = await this.db.query<LinkRow>(
          `INSERT INTO links (code, original_url, expires_at)
           VALUES ($1, $2, $3)
           RETURNING ${LINK_COLUMNS}`,
          [code, input.url, input.expiresAt ?? null],
        );
        return toLink(rows[0]);
      } catch (err) {
        if ((err as { code?: string }).code === UNIQUE_VIOLATION) {
          if (input.customCode) {
            throw new AppError(409, 'CODE_TAKEN', 'That custom code is already in use');
          }
          continue; // random collision: try a new code
        }
        throw err;
      }
    }

    throw new AppError(503, 'CODE_GENERATION_FAILED', 'Could not generate a unique code, please retry');
  }

  async getByCode(code: string): Promise<Link | null> {
    const { rows } = await this.db.query<LinkRow>(
      `SELECT ${LINK_COLUMNS} FROM links WHERE code = $1`,
      [code],
    );
    return rows[0] ? toLink(rows[0]) : null;
  }

  async delete(code: string): Promise<boolean> {
    const result = await this.db.query('DELETE FROM links WHERE code = $1', [code]);
    return (result.rowCount ?? 0) > 0;
  }

  /**
   * Finds the target URL and counts the click in ONE atomic statement, so concurrent
   * visitors can never lose an increment.
   */
  async resolve(code: string): Promise<ResolveResult> {
    const updated = await this.db.query<{ id: string; original_url: string }>(
      `UPDATE links
          SET click_count = click_count + 1
        WHERE code = $1
          AND (expires_at IS NULL OR expires_at > now())
        RETURNING id, original_url`,
      [code],
    );

    if (updated.rows[0]) {
      return { status: 'ok', linkId: updated.rows[0].id, url: updated.rows[0].original_url };
    }

    const exists = await this.db.query('SELECT 1 FROM links WHERE code = $1', [code]);
    return exists.rowCount ? { status: 'expired' } : { status: 'not_found' };
  }

  async recordClick(linkId: string, click: ClickInfo): Promise<void> {
    await this.db.query(
      `INSERT INTO clicks (link_id, referrer, user_agent, ip_hash) VALUES ($1, $2, $3, $4)`,
      [linkId, click.referrer, click.userAgent, click.ipHash],
    );
  }

  async getStats(code: string): Promise<LinkStats | null> {
    const link = await this.getByCode(code);
    if (!link) return null;

    const idResult = await this.db.query<{ id: string }>('SELECT id FROM links WHERE code = $1', [code]);
    const linkId = idResult.rows[0].id;

    const byDay = await this.db.query<{ day: string; clicks: number }>(
      `SELECT to_char(date_trunc('day', clicked_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
              count(*)::int AS clicks
         FROM clicks
        WHERE link_id = $1 AND clicked_at >= now() - interval '30 days'
        GROUP BY 1
        ORDER BY 1`,
      [linkId],
    );

    const referrers = await this.db.query<{ referrer: string; clicks: number }>(
      `SELECT COALESCE(referrer, 'direct') AS referrer, count(*)::int AS clicks
         FROM clicks
        WHERE link_id = $1
        GROUP BY 1
        ORDER BY clicks DESC, referrer ASC
        LIMIT 5`,
      [linkId],
    );

    return {
      code: link.code,
      originalUrl: link.originalUrl,
      createdAt: link.createdAt,
      expiresAt: link.expiresAt,
      totalClicks: link.clickCount,
      clicksByDay: byDay.rows.map((r) => ({ date: r.day, clicks: r.clicks })),
      topReferrers: referrers.rows,
    };
  }
}
