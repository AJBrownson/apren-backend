import type { PushPayload, PushProvider, PushSubscriptionRecord } from './push.provider.js';

export interface SentPush {
  readonly subscription: PushSubscriptionRecord;
  readonly payload: PushPayload;
}

/** Collects pushes in memory so tests can assert what would have been delivered. */
export class FakePush implements PushProvider {
  readonly sent: SentPush[] = [];

  send(subscription: PushSubscriptionRecord, payload: PushPayload): Promise<void> {
    this.sent.push({ subscription, payload });
    return Promise.resolve();
  }
}
