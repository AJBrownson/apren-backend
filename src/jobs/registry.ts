import type { PgBoss } from 'pg-boss';
import { LAGOS_TIME_ZONE } from '../lib/time.js';

export interface JobDefinition {
  readonly name: string;
  /** Cron expression in Africa/Lagos when this job runs on a schedule. */
  readonly schedule?: string;
  /** Jobs are idempotent and safe to run twice (ARCHITECTURE.md 11). */
  readonly handler: (data: unknown) => Promise<void>;
}

/**
 * The job registry. One file per job in src/jobs; the worker builds the list with
 * its real dependencies and registers it here.
 *
 * Registers an explicit list so tests can exercise the wiring without pg-boss.
 */
export async function registerDefinitions(
  boss: PgBoss,
  definitions: readonly JobDefinition[],
): Promise<string[]> {
  const registered: string[] = [];

  for (const definition of definitions) {
    await boss.work(definition.name, async (jobs) => {
      for (const job of jobs) {
        await definition.handler(job.data);
      }
    });
    if (definition.schedule !== undefined && typeof boss.schedule === 'function') {
      await boss.schedule(definition.name, definition.schedule, {}, { tz: LAGOS_TIME_ZONE });
    }
    registered.push(definition.name);
  }

  return registered;
}

export function registerJobs(
  boss: PgBoss,
  definitions: readonly JobDefinition[],
): Promise<string[]> {
  return registerDefinitions(boss, definitions);
}
