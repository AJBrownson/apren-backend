import type { PushPayload, PushProvider, PushSubscriptionRecord } from './push.provider.js';

/** Real web-push client. Implemented in Phase 9 with the VAPID keys. */
export class PushClient implements PushProvider {
  constructor(private readonly subject: string) {}

  send(_subscription: PushSubscriptionRecord, _payload: PushPayload): Promise<void> {
    return Promise.reject(
      new Error(`Web push delivery is implemented in Phase 9 (subject ${this.subject})`),
    );
  }
}
