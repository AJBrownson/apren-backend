import type { PgBoss } from 'pg-boss';
import { describe, expect, it, vi } from 'vitest';
import { NoopJobQueue, PgBossJobQueue } from '../queue.js';

describe('job queue seam', () => {
  it('NoopJobQueue resolves without a queue so an API request never fails', async () => {
    await expect(
      new NoopJobQueue().enqueue('translate-listing', {
        listingId: '00000000-0000-4000-8000-000000000000',
      }),
    ).resolves.toBeUndefined();
  });

  it('PgBossJobQueue sends the payload with retry options', async () => {
    const send = vi.fn().mockResolvedValue('job-id');
    const boss = { send } as unknown as PgBoss;

    await new PgBossJobQueue(boss).enqueue('translate-listing', { listingId: 'listing-1' });

    expect(send).toHaveBeenCalledWith(
      'translate-listing',
      { listingId: 'listing-1' },
      { retryLimit: 5, retryDelay: 30, retryBackoff: true },
    );
  });
});
