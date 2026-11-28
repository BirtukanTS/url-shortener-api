import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config';
import { CUSTOM_CODE_REGEX, isReservedCode } from '../lib/code';
import { AppError } from '../lib/errors';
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

export function linksRouter(service: LinkService): Router {
  const router = Router();

  // Create a short link
  router.post('/', createLinkLimiter, async (req, res) => {
    const body = createLinkSchema.parse(req.body);
    const link = await service.create({
      url: body.url,
      customCode: body.customCode,
      expiresAt: body.expiresAt,
    });
    res.status(201).location(`/api/links/${link.code}`).json(present(link));
  });

  // Link details
  router.get('/:code', async (req, res) => {
    const link = await service.getByCode(req.params.code);
    if (!link) throw new AppError(404, 'NOT_FOUND', 'Short link not found');
    res.json(present(link));
  });

  // Click analytics
  router.get('/:code/stats', async (req, res) => {
    const stats = await service.getStats(req.params.code);
    if (!stats) throw new AppError(404, 'NOT_FOUND', 'Short link not found');
    res.json(stats);
  });

  // Delete a link (its click history is removed too)
  router.delete('/:code', async (req, res) => {
    const deleted = await service.delete(req.params.code);
    if (!deleted) throw new AppError(404, 'NOT_FOUND', 'Short link not found');
    res.status(204).send();
  });

  return router;
}
