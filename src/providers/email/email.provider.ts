/** Email seam (ARCHITECTURE.md 12). Delivery is always enqueued, never inline. */
export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
  readonly text?: string;
}

export interface EmailProvider {
  send(message: EmailMessage): Promise<void>;
}
