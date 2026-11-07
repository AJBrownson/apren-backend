import type { PgBoss } from 'pg-boss';
import { describe, expect, it, vi } from 'vitest';
import { registerDefinitions, registerJobs } from '../registry.js';

interface RegisteredWorker {
  readonly name: string;
  readonly handler: (jobs: Array<{ data: unknown }>) => Promise<void>;
}

interface RegisteredSchedule {
  readonly name: string;
  readonly cron: string;
  readonly options: { readonly tz?: string };
}

function stubBoss(): {
  boss: PgBoss;
  workers: RegisteredWorker[];
  schedules: RegisteredSchedule[];
} {
  const workers: RegisteredWorker[] = [];
  const schedules: RegisteredSchedule[] = [];
  const boss = {
    work: (name: string, handler: RegisteredWorker['handler']) => {
      workers.push({ name, handler });
      return Promise.resolve('worker-1');
    },
    schedule: (
      name: string,
      cron: string,
      _data: unknown,
      options: { readonly tz?: string },
    ) => {
      schedules.push({ name, cron, options });
      return Promise.resolve();
    },
  } as unknown as PgBoss;

  return { boss, workers, schedules };
}

describe('job registry', () => {
  it('registers every definition and dispatches each job payload to its handler', async () => {
    const { boss, workers, schedules } = stubBoss();
    const handler = vi.fn(() => Promise.resolve());

    const names = await registerDefinitions(boss, [
      { name: 'send.booking.email', handler },
      { name: 'extend-inventory', schedule: '0 2 * * *', handler },
    ]);

    expect(names).toEqual(['send.booking.email', 'extend-inventory']);
    expect(workers).toHaveLength(2);
    expect(schedules).toEqual([
      { name: 'extend-inventory', cron: '0 2 * * *', options: { tz: 'Africa/Lagos' } },
    ]);

    await workers[0]!.handler([{ data: { to: 'a@example.com' } }, { data: { to: 'b@example.com' } }]);

    expect(handler).toHaveBeenCalledTimes(2);
    expect(handler).toHaveBeenCalledWith({ to: 'a@example.com' });
  });

  it('registers nothing when the worker has no definitions', async () => {
    const { boss, workers } = stubBoss();

    expect(await registerJobs(boss, [])).toEqual([]);
    expect(workers).toEqual([]);
  });
});
