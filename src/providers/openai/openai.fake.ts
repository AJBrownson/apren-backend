import type {
  AiSearchParseInput,
  AiTranslationDraft,
  AiTranslationDraftInput,
  OpenAiProvider,
} from './openai.provider.js';

/**
 * Scripted OpenAI for tests. A test queues the exact model output it wants
 * (including garbage) and the app must validate it the way it would validate a
 * real response.
 */
export class FakeOpenAI implements OpenAiProvider {
  readonly searchInputs: AiSearchParseInput[] = [];
  readonly translationInputs: AiTranslationDraftInput[] = [];

  private readonly searchResults: unknown[] = [];
  private readonly translationResults: AiTranslationDraft[] = [];

  queueSearchResult(result: unknown): void {
    this.searchResults.push(result);
  }

  queueTranslation(result: AiTranslationDraft): void {
    this.translationResults.push(result);
  }

  reset(): void {
    this.searchInputs.length = 0;
    this.translationInputs.length = 0;
    this.searchResults.length = 0;
    this.translationResults.length = 0;
  }

  parseSearchQuery(input: AiSearchParseInput): Promise<unknown> {
    this.searchInputs.push(input);
    if (this.searchResults.length === 0) {
      return Promise.reject(new Error('FakeOpenAI: no scripted search result'));
    }
    return Promise.resolve(this.searchResults.shift());
  }

  draftPidginTranslation(input: AiTranslationDraftInput): Promise<AiTranslationDraft> {
    this.translationInputs.push(input);
    if (this.translationResults.length === 0) {
      return Promise.reject(new Error('FakeOpenAI: no scripted translation'));
    }
    return Promise.resolve(this.translationResults.shift() as AiTranslationDraft);
  }
}
