import { verifyPaystackSignature } from './signature.js';
import type {
  InitializedTransaction,
  InitializeTransactionInput,
  PaystackProvider,
  RefundInput,
  RefundResult,
  ResolvedAccount,
  ResolveAccountInput,
  VerifiedTransaction,
} from './paystack.provider.js';

/**
 * Real Paystack client. Only signature verification is implemented in Phase 0;
 * the HTTP calls land in Phase 8 and must be checked against the current Paystack
 * API reference before they are written.
 */
export class PaystackClient implements PaystackProvider {
  constructor(private readonly secretKey: string) {}

  initializeTransaction(_input: InitializeTransactionInput): Promise<InitializedTransaction> {
    return Promise.reject(new Error('Paystack initializeTransaction is implemented in Phase 8'));
  }

  verifyTransaction(_reference: string): Promise<VerifiedTransaction> {
    return Promise.reject(new Error('Paystack verifyTransaction is implemented in Phase 8'));
  }

  refundTransaction(_input: RefundInput): Promise<RefundResult> {
    return Promise.reject(new Error('Paystack refundTransaction is implemented in Phase 8'));
  }

  resolveAccount(_input: ResolveAccountInput): Promise<ResolvedAccount> {
    return Promise.reject(new Error('Paystack resolveAccount is implemented in Phase 8'));
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean {
    return verifyPaystackSignature(rawBody, signature, this.secretKey);
  }
}
