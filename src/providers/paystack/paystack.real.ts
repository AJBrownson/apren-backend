import { verifyPaystackSignature } from './signature.js';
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

const DEFAULT_BASE_URL = 'https://api.paystack.co';
const REQUEST_TIMEOUT_MS = 10_000;

interface PaystackEnvelope<T> {
  readonly status?: unknown;
  readonly message?: unknown;
  readonly data?: T;
}

/**
 * Real Paystack client. Phase 2 needs account resolution and settlement
 * subaccounts; transactions, refunds and webhook processing land in Phase 8 and
 * must be checked against the current Paystack reference before they are written.
 *
 * Errors never contain the service key or an account number: the message uses the
 * endpoint without its query string.
 */
export class PaystackClient implements PaystackProvider {
  constructor(
    private readonly secretKey: string,
    private readonly baseUrl: string = DEFAULT_BASE_URL,
  ) {}

  private async request<T>(
    path: string,
    init: { readonly method?: 'GET' | 'POST' | 'PUT'; readonly body?: unknown } = {},
  ): Promise<T> {
    const endpoint = path.split('?')[0] ?? path;
    const response = await fetch(`${this.baseUrl}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        authorization: `Bearer ${this.secretKey}`,
        accept: 'application/json',
        'content-type': 'application/json',
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    let parsed: PaystackEnvelope<T> | null = null;
    try {
      const text = await response.text();
      if (text !== '') {
        parsed = JSON.parse(text) as PaystackEnvelope<T>;
      }
    } catch {
      // A non-JSON body (for example an HTML proxy error page) is a failed request.
    }

    if (!response.ok || parsed === null || parsed.status === false || parsed.data === undefined) {
      throw new Error(`Paystack request ${endpoint} failed with status ${response.status}`);
    }

    return parsed.data;
  }

  initializeTransaction(_input: InitializeTransactionInput): Promise<InitializedTransaction> {
    return Promise.reject(new Error('Paystack initializeTransaction is implemented in Phase 8'));
  }

  verifyTransaction(_reference: string): Promise<VerifiedTransaction> {
    return Promise.reject(new Error('Paystack verifyTransaction is implemented in Phase 8'));
  }

  refundTransaction(_input: RefundInput): Promise<RefundResult> {
    return Promise.reject(new Error('Paystack refundTransaction is implemented in Phase 8'));
  }

  async resolveAccount(input: ResolveAccountInput): Promise<ResolvedAccount> {
    const data = await this.request<{ account_name?: unknown; account_number?: unknown }>(
      `/bank/resolve?account_number=${encodeURIComponent(input.accountNumber)}&bank_code=${encodeURIComponent(input.bankCode)}`,
    );

    if (typeof data.account_name !== 'string' || data.account_name.trim() === '') {
      throw new Error('Paystack resolveAccount returned no account name');
    }

    return {
      accountName: data.account_name.trim(),
      accountNumber:
        typeof data.account_number === 'string' ? data.account_number : input.accountNumber,
    };
  }

  async createSubaccount(input: CreateSubaccountInput): Promise<SubaccountResult> {
    const data = await this.request<{ subaccount_code?: unknown }>('/subaccount', {
      method: 'POST',
      body: {
        business_name: input.businessName,
        settlement_bank: input.bankCode,
        account_number: input.accountNumber,
        percentage_charge: input.percentageCharge,
        ...(input.primaryContactEmail === undefined
          ? {}
          : { primary_contact_email: input.primaryContactEmail }),
        ...(input.primaryContactName === undefined
          ? {}
          : { primary_contact_name: input.primaryContactName }),
        ...(input.primaryContactPhone === undefined
          ? {}
          : { primary_contact_phone: input.primaryContactPhone }),
      },
    });

    if (typeof data.subaccount_code !== 'string' || data.subaccount_code === '') {
      throw new Error('Paystack createSubaccount returned no subaccount code');
    }
    return { subaccountCode: data.subaccount_code };
  }

  async updateSubaccount(
    subaccountCode: string,
    input: UpdateSubaccountInput,
  ): Promise<SubaccountResult> {
    const data = await this.request<{ subaccount_code?: unknown }>(
      `/subaccount/${encodeURIComponent(subaccountCode)}`,
      {
        method: 'PUT',
        body: {
          settlement_bank: input.bankCode,
          account_number: input.accountNumber,
          ...(input.businessName === undefined ? {} : { business_name: input.businessName }),
        },
      },
    );

    return {
      subaccountCode:
        typeof data.subaccount_code === 'string' && data.subaccount_code !== ''
          ? data.subaccount_code
          : subaccountCode,
    };
  }

  async listBanks(): Promise<Bank[]> {
    const data = await this.request<unknown>('/bank?currency=NGN&country=nigeria');
    if (!Array.isArray(data)) {
      throw new Error('Paystack listBanks returned an unexpected payload');
    }

    return data.flatMap((entry: unknown): Bank[] => {
      if (typeof entry !== 'object' || entry === null) {
        return [];
      }
      const name = (entry as Record<string, unknown>)['name'];
      const code = (entry as Record<string, unknown>)['code'];
      return typeof name === 'string' && typeof code === 'string' ? [{ name, code }] : [];
    });
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean {
    return verifyPaystackSignature(rawBody, signature, this.secretKey);
  }
}
