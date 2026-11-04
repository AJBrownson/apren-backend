import { describe, expect, it } from 'vitest';
import { resolveLocale } from '../i18n.js';

describe('resolveLocale', () => {
  it('prefers the lang query parameter', () => {
    expect(resolveLocale({ lang: 'pcm', acceptLanguage: 'en-GB,en;q=0.9' })).toBe('pcm');
  });

  it('reads Accept-Language when no query parameter is present', () => {
    expect(resolveLocale({ acceptLanguage: 'pcm' })).toBe('pcm');
    expect(resolveLocale({ acceptLanguage: 'pcm-NG,pcm;q=0.9' })).toBe('pcm');
    expect(resolveLocale({ acceptLanguage: 'en-GB,en;q=0.9' })).toBe('en');
  });

  it('falls back to English for unknown or missing languages', () => {
    expect(resolveLocale({})).toBe('en');
    expect(resolveLocale({ lang: 'fr' })).toBe('en');
    expect(resolveLocale({ acceptLanguage: 'de-DE,fr;q=0.8' })).toBe('en');
    expect(resolveLocale({ lang: 42 })).toBe('en');
  });

  it('handles a repeated header value', () => {
    expect(resolveLocale({ acceptLanguage: ['fr-FR', 'pcm'] })).toBe('pcm');
  });
});
