import type { JobName, JobPayloads, JobQueue } from '../../src/jobs/queue.js';

export interface RecordedJob {
  readonly name: JobName;
  readonly data: JobPayloads[JobName];
}

/** Records enqueues so integration tests can assert and then run the handler. */
export class RecordingJobQueue implements JobQueue {
  readonly jobs: RecordedJob[] = [];

  enqueue<K extends JobName>(name: K, data: JobPayloads[K]): Promise<void> {
    this.jobs.push({ name, data: data as JobPayloads[JobName] });
    return Promise.resolve();
  }

  clear(): void {
    this.jobs.length = 0;
  }
}
