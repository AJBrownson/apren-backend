import type { PgBoss } from 'pg-boss';
import { describe, expect, it, vi } from 'vitest';
import { jobDefinitions, registerDefinitions, registerJobs } from '../registry.js';

interface RegisteredWorker {
  readonly name: string;
  readonly handler: (jobs: Array<{ data: unknown }>) => Promise<void>;
}

function stubBoss(): { boss: PgBoss; workers: RegisteredWorker[] } {
  const workers: RegisteredWorker[] = [];
  const boss = {
    work: (name: string, handler: RegisteredWorker['handler']) => {
      workers.push({ name, handler });
      return Promise.resolve('worker-1');
    },
  } as unknown as PgBoss;

  return { boss, workers };
}

describe('job registry', () => {
  it('starts empty, so the worker boots without jobs in Phase 0', () => {
    expect(jobDefinitions).toEqual([]);
  });

  it('registers every definition and dispatches each job payload to its handler', async () => {
    const { boss, workers } = stubBoss();
    const handler = vi.fn(() => Promise.resolve());

    const names = await registerDefinitions(boss, [{ name: 'send.booking.email', handler }]);

    expect(names).toEqual(['send.booking.email']);
    expect(workers).toHaveLength(1);

    await workers[0]!.handler([{ data: { to: 'a@example.com' } }, { data: { to: 'b@example.com' } }]);

    expect(handler).toHaveBeenCalledTimes(2);
    expect(handler).toHaveBeenCalledWith({ to: 'a@example.com' });
  });

  it('registers nothing while the registry is empty', async () => {
    const { boss, workers } = stubBoss();

    expect(await registerJobs(boss)).toEqual([]);
    expect(workers).toEqual([]);
  });
});
