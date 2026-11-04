/** Web Push seam (ARCHITECTURE.md 12). VAPID keys come from config. */
export interface PushSubscriptionRecord {
  readonly endpoint: string;
  readonly keys: {
    readonly p256dh: string;
    readonly auth: string;
  };
}

export interface PushPayload {
  readonly title: string;
  readonly body: string;
  readonly url?: string;
  readonly data?: Record<string, string>;
}

export interface PushProvider {
  send(subscription: PushSubscriptionRecord, payload: PushPayload): Promise<void>;
}
