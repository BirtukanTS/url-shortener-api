import { createApp } from './app';
import { config } from './config';
import { pool } from './db';
import { logger } from './logger';
import { migrate } from './migrate';

async function main() {
  // Convenient for a small project. Larger teams run migrations as a separate deploy step.
  const applied = await migrate(pool);
  if (applied.length) logger.info({ applied }, 'migrations applied');

  const app = createApp(pool);
  // Express 5 passes startup errors (for example "port already in use") to this callback.
  const server = app.listen(config.PORT, (err?: Error) => {
    if (err) {
      logger.error({ err }, `Could not listen on port ${config.PORT}`);
      process.exit(1);
    }
    logger.info(`Server listening on port ${config.PORT}`);
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'shutting down');
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error({ err }, 'failed to start');
  process.exit(1);
});
