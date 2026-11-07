import type { Server } from 'node:http';
import { PgBoss } from 'pg-boss';
import { createApp } from './app.js';
import { config } from './config/env.js';
import { PgBossJobQueue } from './jobs/queue.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';

/**
 * API entry. It also owns a pg-boss client for sending jobs; the handlers run only
 * in the worker service (ARCHITECTURE.md 11). pg-boss uses the session/direct
 * connection because the transaction pooler cannot hold its session state.
 */
const boss = new PgBoss({
  connectionString: config.directUrl,
  schema: 'pgboss',
});

boss.on('error', (error: Error) => {
  logger.error({ err: error }, 'pg-boss error');
});

let server: Server | undefined;
let shuttingDown = false;

async function main(): Promise<void> {
  await boss.start();
  const app = createApp({ jobs: new PgBossJobQueue(boss) });
  server = app.listen(config.port, () => {
    logger.info({ port: config.port, env: config.nodeEnv }, '7even api listening');
  });
}

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');

  if (server !== undefined) {
    await new Promise<void>((resolve, reject) => {
      server?.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
  await boss.stop();
  await prisma.$disconnect();
  logger.info('shutdown complete');
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    void shutdown(signal)
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        logger.error({ err: error }, 'shutdown failed');
        process.exit(1);
      });
  });
}

void main().catch((error: unknown) => {
  logger.error({ err: error }, 'api failed to start');
  process.exit(1);
});
