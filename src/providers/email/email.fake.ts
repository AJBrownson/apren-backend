import type { EmailMessage, EmailProvider } from './email.provider.js';

/** Collects messages in memory so tests can assert what would have been sent. */
export class FakeEmail implements EmailProvider {
  readonly sent: EmailMessage[] = [];

  send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}
