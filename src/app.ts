import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import type { Pool } from 'pg';
import swaggerUi from 'swagger-ui-express';
import { config } from './config';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { requestLogger } from './middleware/requestLogger';
import { openApiSpec } from './openapi';
import { linksRouter } from './routes/links';
import { redirectRouter } from './routes/redirect';
import { LinkService } from './services/linkService';

export function createApp(db: Pool) {
  const service = new LinkService(db);
  const app = express();

  app.set('trust proxy', config.TRUST_PROXY);
  app.disable('x-powered-by');

  // Swagger UI is mounted before helmet so its scripts are not blocked by the strict default CSP.
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  app.use(helmet());
  app.use(cors());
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

  app.use('/api/links', linksRouter(service));

  // Must come after every fixed route: it matches any single path segment.
  app.use('/', redirectRouter(service));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
