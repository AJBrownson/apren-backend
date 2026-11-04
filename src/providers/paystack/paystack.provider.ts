/**
 * Paystack seam (ARCHITECTURE.md 6.3). The real client is completed in Phase 8;
 * the interface is fixed now so booking and payment code can be built against it.
 * All amounts are kobo `bigint`.
 */
export interface InitializeTransactionInput {
  readonly email: string;
  readonly amountKobo: bigint;
  readonly reference: string;
  readonly callbackUrl: string;
  readonly subaccountCode: string;
  /** 7even's commission for this transaction, passed as Paystack's flat `transaction_charge`. */
  readonly transactionChargeKobo: bigint;
  readonly metadata: Record<string, string>;
}

export interface InitializedTransaction {
  readonly authorizationUrl: string;
  readonly accessCode: string;
  readonly reference: string;
}

export type PaystackChargeStatus = 'success' | 'failed' | 'abandoned' | 'pending';

export interface VerifiedTransaction {
  readonly reference: string;
  readonly status: PaystackChargeStatus;
  readonly amountKobo: bigint;
  readonly currency: string;
  readonly feeKobo: bigint | null;
  readonly channel: string | null;
  readonly providerTransactionId: string | null;
  readonly paidAt: Date | null;
}

export interface RefundInput {
  readonly reference: string;
  readonly amountKobo: bigint;
  readonly reason: string;
}

export type PaystackRefundStatus = 'pending' | 'processed' | 'failed';

export interface RefundResult {
  readonly providerRefundId: string;
  readonly status: PaystackRefundStatus;
}

export interface ResolveAccountInput {
  readonly bankCode: string;
  readonly accountNumber: string;
}

/** Returns the account name and the full number to the caller; only the last 4 are persisted. */
export interface ResolvedAccount {
  readonly accountName: string;
  readonly accountNumber: string;
}

export interface PaystackProvider {
  initializeTransaction(input: InitializeTransactionInput): Promise<InitializedTransaction>;
  verifyTransaction(reference: string): Promise<VerifiedTransaction>;
  refundTransaction(input: RefundInput): Promise<RefundResult>;
  resolveAccount(input: ResolveAccountInput): Promise<ResolvedAccount>;
  /** HMAC SHA512 of the raw request body, compared against `x-paystack-signature`. */
  verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean;
}
