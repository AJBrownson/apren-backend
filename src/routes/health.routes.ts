import { Router } from 'express';
import { AppError } from '../lib/errors.js';
import type { PrismaClient } from '../lib/prisma.js';
import { clock } from '../lib/time.js';

interface PgbossSchemaRow {
  present: boolean;
}

export interface HealthRouterDeps {
  readonly prisma: PrismaClient;
}

/**
 * `/health` is liveness (the process is up). `/ready` also proves the database is
 * reachable so Render does not route traffic to a process that cannot serve.
 * Jobs run in the worker service, so a missing pg-boss schema is reported but does
 * not fail readiness.
 */
export function createHealthRouter(deps: HealthRouterDeps): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({
      data: {
        status: 'ok',
        uptimeSeconds: Math.floor(process.uptime()),
        at: clock.nowIso(),
      },
    });
  });

  router.get('/ready', async (_req, res) => {
    try {
      await deps.prisma.$queryRaw`select 1`;
    } catch {
      throw new AppError('SERVICE_UNAVAILABLE', 503, { database: 'unreachable' });
    }

    const [jobsSchema] = await deps.prisma.$queryRaw<PgbossSchemaRow[]>`
      select exists(
        select 1 from information_schema.schemata where schema_name = 'pgboss'
      ) as present
    `;

    res.json({
      data: {
        status: 'ready',
        checks: {
          database: 'ok',
          jobs: jobsSchema?.present === true ? 'ok' : 'not_started',
        },
      },
    });
  });

  return router;
}
