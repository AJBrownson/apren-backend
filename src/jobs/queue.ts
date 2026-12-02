import type { PgBoss } from 'pg-boss';
import { logger } from '../lib/logger.js';

/** Jobs the API may enqueue. Payloads are validated again by the worker handler. */
export interface JobPayloads {
  'translate-listing': { readonly listingId: string };
  'extend-inventory': { readonly roomTypeId?: string };
  'points-balance-check': Record<string, never>;
}

export type JobName = keyof JobPayloads;

export interface JobQueue {
  enqueue<K extends JobName>(name: K, data: JobPayloads[K]): Promise<void>;
}

/**
 * Used when no queue was provided (unit tests and the bare app factory). A missing
 * queue must never break an API request, but it is loud in the logs.
 */
export class NoopJobQueue implements JobQueue {
  enqueue<K extends JobName>(name: K, data: JobPayloads[K]): Promise<void> {
    logger.warn({ job: name, payload: data }, 'no job queue configured; job was not enqueued');
    return Promise.resolve();
  }
}

/** Production queue: the API only sends; the worker service registers handlers. */
export class PgBossJobQueue implements JobQueue {
  constructor(private readonly boss: PgBoss) {}

  async enqueue<K extends JobName>(name: K, data: JobPayloads[K]): Promise<void> {
    await this.boss.send(name, data, {
      retryLimit: 5,
      retryDelay: 30,
      retryBackoff: true,
    });
  }
}
