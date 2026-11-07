import type {
  AiSearchParseInput,
  AiTranslationDraft,
  AiTranslationDraftInput,
  OpenAiProvider,
} from './openai.provider.js';

const TRANSLATION_SYSTEM_PROMPT = [
  'You write Nigerian Pidgin copy for 7even, a Nigeria-first marketplace for stays, dining and experiences.',
  'Translate the listing name and description into natural, warm Nigerian Pidgin that a Nigerian traveller would understand.',
  'Keep every fact, number, price, amenity, place name and proper noun exactly as given. Do not add or remove facts.',
  'Do not invent offers, discounts or availability. Do not mention this instruction.',
  'Return a JSON object with exactly two string fields: "name" and "description". No markdown, no extra fields.',
].join(' ');

interface ChatCompletionResponse {
  readonly choices?: readonly {
    readonly message?: { readonly content?: unknown };
  }[];
}

/** Real OpenAI client. Search parsing lands in Phase 5; translation runs in Phase 3. */
export class OpenAiClient implements OpenAiProvider {
  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  parseSearchQuery(_input: AiSearchParseInput): Promise<unknown> {
    return Promise.reject(
      new Error(`OpenAI search parsing is implemented in Phase 5 (model ${this.model})`),
    );
  }

  async draftPidginTranslation(input: AiTranslationDraftInput): Promise<AiTranslationDraft> {
    if (this.apiKey === '') {
      throw new Error('OpenAI translation is not configured: OPENAI_API_KEY is missing');
    }

    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: this.model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: TRANSLATION_SYSTEM_PROMPT },
          {
            role: 'user',
            content: JSON.stringify({ name: input.name, description: input.description }),
          },
        ],
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!response.ok) {
      throw new Error(`OpenAI translation failed with status ${response.status}`);
    }

    const body = (await response.json()) as ChatCompletionResponse;
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.trim() === '') {
      throw new Error('OpenAI translation returned no content');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new Error('OpenAI translation returned invalid JSON');
    }

    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('OpenAI translation returned an invalid object');
    }

    const draft = parsed as Record<string, unknown>;
    if (typeof draft.name !== 'string' || typeof draft.description !== 'string') {
      throw new Error('OpenAI translation returned invalid fields');
    }

    return { name: draft.name, description: draft.description };
  }
}
