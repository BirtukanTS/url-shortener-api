import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config';
import { CUSTOM_CODE_REGEX, isReservedCode } from '../lib/code';
import { AppError } from '../lib/errors';
import { getAuth, requireAuth } from '../middleware/auth';
import type { AuthContext } from '../middleware/auth';
import { createLinkLimiter } from '../middleware/rateLimit';
import type { Link, LinkService } from '../services/linkService';

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/** Express types a URL parameter as string | string[], so read it safely as a plain string. */
function codeFrom(params: Record<string, string | string[] | undefined>): string {
  const value = params.code;
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

const createLinkSchema = z.object({
  url: z
    .string({ required_error: 'url is required' })
    .max(2048, 'url must be at most 2048 characters')
    .refine(isHttpUrl, 'url must be a valid http:// or https:// address'),
  customCode: z
    .string()
    .regex(CUSTOM_CODE_REGEX, 'customCode must be 3-32 characters: letters, numbers, - or _')
    .refine((code) => !isReservedCode(code), 'customCode is reserved')
    .optional(),
  expiresAt: z.coerce
    .date({ invalid_type_error: 'expiresAt must be a valid date' })
    .refine((date) => date.getTime() > Date.now(), 'expiresAt must be in the future')
    .optional(),
});

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().regex(/^\d+$/, 'cursor must be a number').optional(),
});

function present(link: Link) {
  return {
    code: link.code,
    shortUrl: `${config.APP_BASE_URL}/${link.code}`,
    originalUrl: link.originalUrl,
    createdAt: link.createdAt,
    expiresAt: link.expiresAt,
    clickCount: link.clickCount,
  };
}

/**
 * Authorization: being logged in (authentication) is not enough.
 * You may manage a link only if you own it, or you are an admin.
 * 403 = "I know who you are, but you are not allowed".
 */
function assertCanManage(link: Link, auth: AuthContext): void {
  if (auth.role === 'admin' || link.userId === auth.userId) return;
  throw new AppError(403, 'FORBIDDEN', 'You do not have permission to manage this link');
}

export function linksRouter(service: LinkService): Router {
  const router = Router();

  // Create a short link (must be logged in; the link belongs to you)
  router.post('/', requireAuth, createLinkLimiter, async (req, res) => {
    const auth = getAuth(req);
    const body = createLinkSchema.parse(req.body);
    const link = await service.create({
      url: body.url,
      userId: auth.userId,
      customCode: body.customCode,
      expiresAt: body.expiresAt,
    });
    res.status(201).location(`/api/links/${link.code}`).json(present(link));
  });

  // List MY links, newest first, with cursor pagination
  router.get('/', requireAuth, async (req, res) => {
    const auth = getAuth(req);
    const { limit, cursor } = listQuerySchema.parse(req.query);
    const page = await service.listByUser(auth.userId, { limit, cursor });
    res.json({ items: page.items.map(present), nextCursor: page.nextCursor });
  });

  // Public link details
  router.get('/:code', async (req, res) => {
    const link = await service.getByCode(codeFrom(req.params));
    if (!link) throw new AppError(404, 'NOT_FOUND', 'Short link not found');
    res.json(present(link));
  });

  // Click analytics (owner or admin only)
  router.get('/:code/stats', requireAuth, async (req, res) => {
    const auth = getAuth(req);
    const link = await service.getByCode(codeFrom(req.params));
    if (!link) throw new AppError(404, 'NOT_FOUND', 'Short link not found');
    assertCanManage(link, auth);

    const stats = await service.getStats(link.code);
    if (!stats) throw new AppError(404, 'NOT_FOUND', 'Short link not found');
    res.json(stats);
  });

  // Delete a link and its click history (owner or admin only)
  router.delete('/:code', requireAuth, async (req, res) => {
    const auth = getAuth(req);
    const link = await service.getByCode(codeFrom(req.params));
    if (!link) throw new AppError(404, 'NOT_FOUND', 'Short link not found');
    assertCanManage(link, auth);

    await service.delete(link.code);
    res.status(204).send();
  });

  return router;
}
