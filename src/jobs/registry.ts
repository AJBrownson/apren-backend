import type { PgBoss } from 'pg-boss';

export interface JobDefinition {
  readonly name: string;
  /** Jobs are idempotent and safe to run twice (ARCHITECTURE.md 11). */
  readonly handler: (data: unknown) => Promise<void>;
}

/**
 * The job registry. One file per job lands in src/jobs and is added here; the
 * worker service registers whatever the list contains.
 */
export const jobDefinitions: readonly JobDefinition[] = [];

/** Registers an explicit list. Split out so tests can exercise the wiring. */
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
    registered.push(definition.name);
  }

  return registered;
}

export function registerJobs(boss: PgBoss): Promise<string[]> {
  return registerDefinitions(boss, jobDefinitions);
}
