import type { Locale } from '../../lib/i18n.js';

/**
 * OpenAI seam (ARCHITECTURE.md 10, 9). The model never writes SQL and never sees
 * the database: it returns data only, which the caller validates with zod.
 */
export interface AiSearchParseInput {
  readonly query: string;
  readonly locale: Locale;
  /** Today's date in Africa/Lagos, so relative dates resolve correctly. */
  readonly today: string;
}

export interface AiTranslationDraftInput {
  readonly name: string;
  readonly description: string;
}

export interface AiTranslationDraft {
  readonly name: string;
  readonly description: string;
}

export interface OpenAiProvider {
  /** Raw model output, unvalidated. The search module validates it before use. */
  parseSearchQuery(input: AiSearchParseInput): Promise<unknown>;
  draftPidginTranslation(input: AiTranslationDraftInput): Promise<AiTranslationDraft>;
}
