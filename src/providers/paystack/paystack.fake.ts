import { signPaystackPayload, verifyPaystackSignature } from './signature.js';
import type {
  Bank,
  CreateSubaccountInput,
  InitializedTransaction,
  InitializeTransactionInput,
  PaystackProvider,
  RefundInput,
  RefundResult,
  ResolvedAccount,
  ResolveAccountInput,
  SubaccountResult,
  UpdateSubaccountInput,
  VerifiedTransaction,
} from './paystack.provider.js';

export interface SimulateChargeSuccessOptions {
  readonly feeKobo?: bigint;
  readonly amountKobo?: bigint;
  readonly currency?: string;
  readonly channel?: string;
}

export interface ChargeSuccessEventInput {
  readonly reference: string;
  readonly amountKobo: bigint;
  readonly feeKobo?: bigint;
  readonly channel?: string;
  readonly bookingId?: string;
}

export interface SignedWebhook {
  readonly body: Buffer;
  readonly signature: string;
}

const DEFAULT_BANKS: readonly Bank[] = [
  { name: 'Access Bank', code: '044' },
  { name: 'First Bank of Nigeria', code: '011' },
  { name: 'Guaranty Trust Bank', code: '058' },
  { name: 'United Bank for Africa', code: '033' },
  { name: 'Zenith Bank', code: '057' },
];

/**
 * In-memory Paystack for tests (TESTING.md 4). It records what the app asked for and
 * lets a test script the outcomes, so no test ever calls Paystack.
 */
export class FakePaystack implements PaystackProvider {
  readonly initialized: InitializeTransactionInput[] = [];
  readonly refunds: Array<{ providerRefundId: string; input: RefundInput }> = [];
  readonly subaccountsCreated: CreateSubaccountInput[] = [];
  readonly subaccountUpdates: Array<{ subaccountCode: string; input: UpdateSubaccountInput }> = [];

  private readonly transactions = new Map<string, VerifiedTransaction>();
  private readonly refundsById = new Map<string, RefundResult>();
  private readonly accountNames = new Map<string, string>();
  private readonly subaccountCodes = new Set<string>();
  private banks: Bank[] = [...DEFAULT_BANKS];
  private resolveFailure: Error | null = null;
  private sequence = 0;

  constructor(private readonly secretKey: string = 'sk_test_fake') {}

  initializeTransaction(input: InitializeTransactionInput): Promise<InitializedTransaction> {
    this.initialized.push(input);
    this.transactions.set(input.reference, {
      reference: input.reference,
      status: 'pending',
      amountKobo: input.amountKobo,
      currency: 'NGN',
      feeKobo: null,
      channel: null,
      providerTransactionId: null,
      paidAt: null,
    });
    this.sequence += 1;

    return Promise.resolve({
      authorizationUrl: `https://checkout.paystack.test/${input.reference}`,
      accessCode: `access_${String(this.sequence)}`,
      reference: input.reference,
    });
  }

  verifyTransaction(reference: string): Promise<VerifiedTransaction> {
    const transaction = this.transactions.get(reference);
    if (transaction === undefined) {
      return Promise.reject(new Error(`FakePaystack: unknown reference ${reference}`));
    }
    return Promise.resolve(transaction);
  }

  refundTransaction(input: RefundInput): Promise<RefundResult> {
    this.sequence += 1;
    const result: RefundResult = {
      providerRefundId: `refund_${String(this.sequence)}`,
      status: 'pending',
    };
    this.refunds.push({ providerRefundId: result.providerRefundId, input });
    this.refundsById.set(result.providerRefundId, result);
    return Promise.resolve(result);
  }

  resolveAccount(input: ResolveAccountInput): Promise<ResolvedAccount> {
    if (this.resolveFailure !== null) {
      return Promise.reject(this.resolveFailure);
    }
    const accountName = this.accountNames.get(input.accountNumber) ?? 'TEST ACCOUNT NAME';
    return Promise.resolve({ accountName, accountNumber: input.accountNumber });
  }

  createSubaccount(input: CreateSubaccountInput): Promise<SubaccountResult> {
    this.sequence += 1;
    const subaccountCode = `ACCT_test_${String(this.sequence)}`;
    this.subaccountsCreated.push(input);
    this.subaccountCodes.add(subaccountCode);
    return Promise.resolve({ subaccountCode });
  }

  updateSubaccount(
    subaccountCode: string,
    input: UpdateSubaccountInput,
  ): Promise<SubaccountResult> {
    if (!this.subaccountCodes.has(subaccountCode)) {
      return Promise.reject(new Error(`FakePaystack: unknown subaccount ${subaccountCode}`));
    }
    this.subaccountUpdates.push({ subaccountCode, input });
    return Promise.resolve({ subaccountCode });
  }

  listBanks(): Promise<Bank[]> {
    return Promise.resolve([...this.banks]);
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean {
    return verifyPaystackSignature(rawBody, signature, this.secretKey);
  }

  /** Test control: pretend the guest paid. */
  simulateChargeSuccess(reference: string, options: SimulateChargeSuccessOptions = {}): void {
    const existing = this.transactions.get(reference);
    const amountKobo = options.amountKobo ?? existing?.amountKobo;
    if (amountKobo === undefined) {
      throw new Error(`FakePaystack: simulateChargeSuccess needs an amount for ${reference}`);
    }

    this.transactions.set(reference, {
      reference,
      status: 'success',
      amountKobo,
      currency: options.currency ?? existing?.currency ?? 'NGN',
      feeKobo: options.feeKobo ?? null,
      channel: options.channel ?? 'card',
      providerTransactionId: `txn_${reference}`,
      paidAt: new Date(),
    });
  }

  /** Test control: pretend the charge failed. */
  simulateChargeFailed(reference: string): void {
    const existing = this.transactions.get(reference);
    if (existing === undefined) {
      throw new Error(`FakePaystack: unknown reference ${reference}`);
    }
    this.transactions.set(reference, { ...existing, status: 'failed' });
  }

  /** Test control: pretend Paystack reported a refund as processed. */
  simulateRefundProcessed(providerRefundId: string): void {
    const existing = this.refundsById.get(providerRefundId);
    if (existing === undefined) {
      throw new Error(`FakePaystack: unknown refund ${providerRefundId}`);
    }
    this.refundsById.set(providerRefundId, { ...existing, status: 'processed' });
  }

  /** Current refund status, so a test can assert what a webhook would have changed. */
  refundStatus(providerRefundId: string): RefundResult | undefined {
    return this.refundsById.get(providerRefundId);
  }

  /** Builds a `charge.success` webhook body in Paystack's event shape. */
  chargeSuccessEvent(input: ChargeSuccessEventInput): Record<string, unknown> {
    return {
      event: 'charge.success',
      data: {
        id: `txn_${input.reference}`,
        reference: input.reference,
        amount: Number(input.amountKobo),
        currency: 'NGN',
        status: 'success',
        channel: input.channel ?? 'card',
        fees: input.feeKobo === undefined ? null : Number(input.feeKobo),
        paid_at: new Date().toISOString(),
        metadata: input.bookingId === undefined ? {} : { bookingId: input.bookingId },
      },
    };
  }

  /** Serializes and signs a webhook body exactly as Paystack would. */
  signedWebhook(payload: unknown): SignedWebhook {
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    return { body, signature: signPaystackPayload(body, this.secretKey) };
  }

  /** Test control: sets the account name `resolveAccount` returns for a number. */
  setResolvedAccountName(accountNumber: string, accountName: string): void {
    this.accountNames.set(accountNumber, accountName);
  }

  /** Test control: makes `resolveAccount` fail, to exercise the error path. */
  setResolveFailure(error: Error | null): void {
    this.resolveFailure = error;
  }

  /** Test control: replaces the bank list returned by `listBanks`. */
  setBanks(banks: readonly Bank[]): void {
    this.banks = [...banks];
  }

  /** Test control: clears recorded calls and scripted outcomes between tests. */
  reset(): void {
    this.initialized.length = 0;
    this.refunds.length = 0;
    this.subaccountsCreated.length = 0;
    this.subaccountUpdates.length = 0;
    this.transactions.clear();
    this.refundsById.clear();
    this.accountNames.clear();
    this.subaccountCodes.clear();
    this.banks = [...DEFAULT_BANKS];
    this.resolveFailure = null;
    this.sequence = 0;
  }
}
