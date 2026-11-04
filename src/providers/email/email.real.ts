import type { EmailMessage, EmailProvider } from './email.provider.js';

/** Real Resend client. Implemented in Phase 9 (notifications). */
export class EmailClient implements EmailProvider {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}

  send(_message: EmailMessage): Promise<void> {
    return Promise.reject(
      new Error(`Email delivery is implemented in Phase 9 (${this.from}, key ${this.apiKey === '' ? 'missing' : 'set'})`),
    );
  }
}
