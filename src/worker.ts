import { PgBoss } from 'pg-boss';
import { config } from './config/env.js';
import { createJobDefinitions } from './jobs/definitions.js';
import { registerJobs } from './jobs/registry.js';
import { createLogger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { AuditService } from './modules/admin/audit.service.js';
import { createProviders } from './providers/index.js';

const logger = createLogger({ service: 'seven-worker' });

/**
 * Worker service entry. Same codebase and image as the API, different start
 * command (ARCHITECTURE.md 2). pg-boss uses the direct/session connection because
 * the transaction pooler cannot hold session state.
 */
const boss = new PgBoss({
  connectionString: config.directUrl,
  schema: 'pgboss',
});

boss.on('error', (error: Error) => {
  logger.error({ err: error }, 'pg-boss error');
});

async function main(): Promise<void> {
  await boss.start();
  const providers = createProviders(config);
  const definitions = createJobDefinitions({
    prisma,
    providers,
    audit: new AuditService(prisma),
    model: config.openai.model,
  });
  const jobs = await registerJobs(boss, definitions);
  logger.info({ jobCount: jobs.length, jobs }, '7even worker listening');
}

let shuttingDown = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info({ signal }, 'worker shutting down');
  await boss.stop();
  await prisma.$disconnect();
  logger.info('worker stopped');
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    void shutdown(signal)
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        logger.error({ err: error }, 'worker shutdown failed');
        process.exit(1);
      });
  });
}

void main().catch((error: unknown) => {
  logger.error({ err: error }, 'worker failed to start');
  process.exit(1);
});
