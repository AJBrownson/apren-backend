/**
 * Language resolution (ARCHITECTURE.md 9): `?lang=` wins, then Accept-Language,
 * then `en`. Unknown values fall back to `en` rather than failing the request.
 */
export const SUPPORTED_LOCALES = ['en', 'pcm'] as const;

export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'en';

function normalize(value: string): Locale | null {
  const primary = value.trim().toLowerCase().split(/[-_]/)[0];
  if (primary === 'en') {
    return 'en';
  }
  if (primary === 'pcm') {
    return 'pcm';
  }
  return null;
}

export interface LocaleInput {
  /** `?lang=` query value. */
  readonly lang?: unknown;
  /** Raw `Accept-Language` header. */
  readonly acceptLanguage?: string | readonly string[] | undefined;
}

export function resolveLocale(input: LocaleInput = {}): Locale {
  if (typeof input.lang === 'string' && input.lang.trim() !== '') {
    return normalize(input.lang) ?? DEFAULT_LOCALE;
  }

  const header = Array.isArray(input.acceptLanguage)
    ? input.acceptLanguage.join(',')
    : input.acceptLanguage;

  if (typeof header === 'string' && header.trim() !== '') {
    for (const part of header.split(',')) {
      const locale = normalize(part.split(';')[0] ?? '');
      if (locale !== null) {
        return locale;
      }
    }
  }

  return DEFAULT_LOCALE;
}
