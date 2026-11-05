import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaystackClient } from '../paystack/paystack.real.js';

const SECRET_KEY = 'sk_test_secret_must_not_leak';
const ACCOUNT_NUMBER = '0123456789';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function client(): PaystackClient {
  return new PaystackClient(SECRET_KEY, 'https://paystack.test');
}

describe('PaystackClient.resolveAccount', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('calls the resolve endpoint and returns the account name', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        status: true,
        data: { account_name: 'ADA OBI', account_number: ACCOUNT_NUMBER },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const resolved = await client().resolveAccount({
      bankCode: '058',
      accountNumber: ACCOUNT_NUMBER,
    });

    expect(resolved).toEqual({ accountName: 'ADA OBI', accountNumber: ACCOUNT_NUMBER });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(
      `https://paystack.test/bank/resolve?account_number=${ACCOUNT_NUMBER}&bank_code=058`,
    );
    expect((init as RequestInit | undefined)?.headers).toMatchObject({
      authorization: `Bearer ${SECRET_KEY}`,
    });
    expect((init as RequestInit | undefined)?.signal).toBeDefined();
  });

  it('throws a safe error that carries neither the key nor the account number', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ message: 'failed' }, 422)),
    );

    const error: unknown = await client()
      .resolveAccount({ bankCode: '058', accountNumber: ACCOUNT_NUMBER })
      .catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toBe('Paystack request /bank/resolve failed with status 422');
    expect(message).not.toContain(SECRET_KEY);
    expect(message).not.toContain(ACCOUNT_NUMBER);
  });
});

describe('PaystackClient subaccounts', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates a subaccount with percentage_charge and contact details', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ status: true, data: { subaccount_code: 'ACCT_abc' } }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await client().createSubaccount({
      businessName: 'Ada Stays',
      bankCode: '058',
      accountNumber: ACCOUNT_NUMBER,
      percentageCharge: 0,
      primaryContactEmail: 'owner@example.test',
      primaryContactName: 'Ada Obi',
      primaryContactPhone: '+2348012345678',
    });

    expect(result).toEqual({ subaccountCode: 'ACCT_abc' });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://paystack.test/subaccount');
    expect((init as RequestInit | undefined)?.method).toBe('POST');
    expect(JSON.parse(String((init as RequestInit | undefined)?.body))).toEqual({
      business_name: 'Ada Stays',
      settlement_bank: '058',
      account_number: ACCOUNT_NUMBER,
      percentage_charge: 0,
      primary_contact_email: 'owner@example.test',
      primary_contact_name: 'Ada Obi',
      primary_contact_phone: '+2348012345678',
    });
  });

  it('re-points an existing subaccount with PUT', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ status: true, data: { subaccount_code: 'ACCT_abc' } }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await client().updateSubaccount('ACCT_abc', {
      businessName: 'Ada Stays',
      bankCode: '044',
      accountNumber: '1111222233',
    });

    expect(result).toEqual({ subaccountCode: 'ACCT_abc' });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://paystack.test/subaccount/ACCT_abc');
    expect((init as RequestInit | undefined)?.method).toBe('PUT');
    expect(JSON.parse(String((init as RequestInit | undefined)?.body))).toEqual({
      business_name: 'Ada Stays',
      settlement_bank: '044',
      account_number: '1111222233',
    });
  });

  it('fails when Paystack does not return a subaccount code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ status: true, data: {} })),
    );

    await expect(
      client().createSubaccount({
        businessName: 'Ada Stays',
        bankCode: '058',
        accountNumber: ACCOUNT_NUMBER,
        percentageCharge: 0,
      }),
    ).rejects.toThrow(/no subaccount code/);
  });
});

describe('PaystackClient.listBanks', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the NGN bank list and drops malformed entries', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        status: true,
        data: [
          { name: 'Guaranty Trust Bank', code: '058' },
          { name: 'Broken' },
          null,
          { name: 'Kuda Bank', code: '090267' },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const banks = await client().listBanks();

    expect(banks).toEqual([
      { name: 'Guaranty Trust Bank', code: '058' },
      { name: 'Kuda Bank', code: '090267' },
    ]);
    const [url] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://paystack.test/bank?currency=NGN&country=nigeria');
  });

  it('treats a non-JSON body as a failed request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response('<html>bad gateway</html>', { status: 502 })),
    );

    await expect(client().listBanks()).rejects.toThrow(/failed with status 502/);
  });
});
