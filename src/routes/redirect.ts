import { createHash } from 'node:crypto';
import { Router } from 'express';
import { config } from '../config';
import { AppError } from '../lib/errors';
import { logger } from '../logger';
import type { LinkService } from '../services/linkService';

function referrerHost(header: string | undefined): string | null {
  if (!header) return null;
  try {
    return new URL(header).hostname || null;
  } catch {
    return null;
  }
}

export function redirectRouter(service: LinkService): Router {
  const router = Router();

  router.get('/:code', async (req, res) => {
    const result = await service.resolve(req.params.code);

    if (result.status === 'not_found') {
      throw new AppError(404, 'NOT_FOUND', 'Short link not found');
    }
    if (result.status === 'expired') {
      throw new AppError(410, 'EXPIRED', 'This link has expired');
    }

    // Record analytics in the background so the visitor is never slowed down by it.
    // Privacy: we store a salted hash of the IP, never the IP itself.
    service
      .recordClick(result.linkId, {
        referrer: referrerHost(req.get('referer')),
        userAgent: req.get('user-agent')?.slice(0, 256) ?? null,
        ipHash: req.ip ? createHash('sha256').update(config.IP_HASH_SALT + req.ip).digest('hex') : null,
      })
      .catch((err) => logger.error({ err }, 'failed to record click'));

    // 302 (temporary) on purpose: a 301 would be cached by browsers, so repeat visits
    // would skip our server and never be counted.
    res.redirect(302, result.url);
  });

  return router;
}
