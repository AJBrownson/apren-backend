import type {
  AiSearchParseInput,
  AiTranslationDraft,
  AiTranslationDraftInput,
  OpenAiProvider,
} from './openai.provider.js';

/** Real OpenAI client. Implemented in Phase 5 (search) and Phase 3 (translation). */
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

  draftPidginTranslation(_input: AiTranslationDraftInput): Promise<AiTranslationDraft> {
    return Promise.reject(
      new Error(`OpenAI translation drafts are implemented in Phase 3 (key ${this.apiKey === '' ? 'missing' : 'set'})`),
    );
  }
}
