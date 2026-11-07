import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAiClient, SEARCH_FILTER_JSON_SCHEMA } from '../openai/openai.real.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function chatResponse(content: string): Response {
  return jsonResponse({ choices: [{ message: { content } }] });
}

const API_KEY = 'sk-test-secret-must-not-leak';

function client(): OpenAiClient {
  return new OpenAiClient(API_KEY, 'gpt-test');
}

describe('OpenAiClient.parseSearchQuery', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the strict JSON schema and today in Africa/Lagos and returns parsed JSON', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      chatResponse(
        JSON.stringify({
          vertical: 'STAY',
          state: 'Lagos',
          city: 'Lekki',
          q: null,
          checkIn: '2026-12-20',
          checkOut: '2026-12-22',
          date: null,
          guests: 2,
          rooms: 1,
          minPriceKobo: null,
          maxPriceKobo: 5_000_000,
          amenities: ['WiFi'],
          sort: 'price_asc',
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const output = await client().parseSearchQuery({
      query: 'Abeg find me hotel for Lekki under 50k with wifi',
      locale: 'pcm',
      today: '2026-12-18',
    });

    expect(output).toMatchObject({
      vertical: 'STAY',
      state: 'Lagos',
      city: 'Lekki',
      maxPriceKobo: 5_000_000,
      amenities: ['WiFi'],
      sort: 'price_asc',
    });

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    const request = init as RequestInit | undefined;
    expect(request?.headers).toMatchObject({ authorization: `Bearer ${API_KEY}` });
    const body = JSON.parse(String(request?.body)) as {
      model?: string;
      response_format?: {
        type?: string;
        json_schema?: { name?: string; strict?: boolean; schema?: unknown };
      };
      messages?: { role: string; content: string }[];
    };
    expect(body.model).toBe('gpt-test');
    expect(body.response_format).toEqual({
      type: 'json_schema',
      json_schema: {
        name: 'search_filters',
        strict: true,
        schema: SEARCH_FILTER_JSON_SCHEMA,
      },
    });
    expect(body.messages?.[0]?.role).toBe('system');
    expect(body.messages?.[0]?.content).toContain('Pidgin');
    expect(body.messages?.[1]?.content).toContain('2026-12-18');
  });

  it('fails without exposing the API key and rejects empty or invalid JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ error: 'boom' }, 502)),
    );

    const error: unknown = await client()
      .parseSearchQuery({ query: 'hotels in Lagos', locale: 'en', today: '2026-12-18' })
      .catch((thrown: unknown) => thrown);
    expect((error as Error).message).toBe('OpenAI search failed with status 502');
    expect((error as Error).message).not.toContain(API_KEY);

    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(chatResponse('')));
    await expect(
      client().parseSearchQuery({ query: 'hotels', locale: 'en', today: '2026-12-18' }),
    ).rejects.toThrow(/no content/);

    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(chatResponse('not-json')));
    await expect(
      client().parseSearchQuery({ query: 'hotels', locale: 'en', today: '2026-12-18' }),
    ).rejects.toThrow(/invalid JSON/);

    await expect(
      new OpenAiClient('', 'gpt-test').parseSearchQuery({
        query: 'hotels',
        locale: 'en',
        today: '2026-12-18',
      }),
    ).rejects.toThrow(/not configured/);
  });
});

describe('OpenAiClient.draftPidginTranslation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks for a JSON object and returns the two translated fields', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      chatResponse(
        JSON.stringify({
          name: 'Ada Garden Suites',
          description: 'Na quiet garden place wey dey near airport.',
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const draft = await client().draftPidginTranslation({
      name: 'Ada Garden Suites',
      description: 'A quiet garden stay a short drive from the airport.',
    });

    expect(draft).toEqual({
      name: 'Ada Garden Suites',
      description: 'Na quiet garden place wey dey near airport.',
    });

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    const request = init as RequestInit | undefined;
    expect(request?.headers).toMatchObject({ authorization: `Bearer ${API_KEY}` });
    const body = JSON.parse(String(request?.body)) as {
      model?: string;
      response_format?: { type?: string };
      messages?: Array<{ role: string; content: string }>;
    };
    expect(body.model).toBe('gpt-test');
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages?.[0]?.role).toBe('system');
    expect(body.messages?.[1]?.content).toContain('Ada Garden Suites');
  });

  it('fails without exposing the API key', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ error: 'boom' }, 500)),
    );

    const error: unknown = await client()
      .draftPidginTranslation({ name: 'Stay', description: 'A description.' })
      .catch((thrown: unknown) => thrown);

    expect((error as Error).message).toBe('OpenAI translation failed with status 500');
    expect((error as Error).message).not.toContain(API_KEY);
  });

  it('rejects empty content, invalid JSON and missing fields', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(chatResponse('')));
    await expect(
      client().draftPidginTranslation({ name: 'Stay', description: 'A description.' }),
    ).rejects.toThrow(/no content/);

    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(chatResponse('not json')));
    await expect(
      client().draftPidginTranslation({ name: 'Stay', description: 'A description.' }),
    ).rejects.toThrow(/invalid JSON/);

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(chatResponse(JSON.stringify({ name: 'Stay' }))),
    );
    await expect(
      client().draftPidginTranslation({ name: 'Stay', description: 'A description.' }),
    ).rejects.toThrow(/invalid fields/);
  });

  it('refuses to call OpenAI without an API key', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      new OpenAiClient('', 'gpt-test').draftPidginTranslation({
        name: 'Stay',
        description: 'A description.',
      }),
    ).rejects.toThrow(/not configured/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
