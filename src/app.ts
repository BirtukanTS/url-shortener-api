import path from 'node:path';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import type { Pool } from 'pg';
import swaggerUi from 'swagger-ui-express';
import { config } from './config';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { requestLogger } from './middleware/requestLogger';
import { openApiSpec } from './openapi';
import { authRouter } from './routes/auth';
import { linksRouter } from './routes/links';
import { redirectRouter } from './routes/redirect';
import { AuthService } from './services/authService';
import { LinkService } from './services/linkService';

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

export function createApp(db: Pool) {
  const service = new LinkService(db);
  const authService = new AuthService(db);
  const app = express();

  app.set('trust proxy', config.TRUST_PROXY);
  app.disable('x-powered-by');

  // Swagger UI is mounted before helmet so its scripts are not blocked by the strict default CSP.
  // persistAuthorization keeps your pasted token after a page refresh.
  app.use(
    '/docs',
    swaggerUi.serve,
    swaggerUi.setup(openApiSpec, { swaggerOptions: { persistAuthorization: true } }),
  );

  // Outside production the app runs on plain http://localhost, so do not force https for assets.
  app.use(
    helmet(
      config.NODE_ENV === 'production'
        ? undefined
        : { contentSecurityPolicy: { useDefaults: true, directives: { 'upgrade-insecure-requests': null } } },
    ),
  );
  app.use(cors());

  // The small web UI (plain HTML/CSS/JS in the public folder), served at /ui/
  app.get('/', (_req, res) => {
    res.redirect(302, '/ui/');
  });
  app.use('/ui', express.static(PUBLIC_DIR));

  app.use(express.json({ limit: '10kb' }));
  app.use(requestLogger);

  app.get('/health', async (_req, res) => {
    try {
      await db.query('SELECT 1');
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });

  app.use('/api/auth', authRouter(authService));
  app.use('/api/links', linksRouter(service));

  // Must come after every fixed route: it matches any single path segment.
  app.use('/', redirectRouter(service));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
