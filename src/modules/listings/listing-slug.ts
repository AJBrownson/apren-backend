import { randomBytes } from 'node:crypto';

const MAX_BASE_LENGTH = 60;

/** Lowercase ASCII words joined by single hyphens. Used for public listing URLs. */
export function slugBase(value: string): string {
  const base = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_BASE_LENGTH)
    .replace(/-+$/g, '');

  return base === '' ? 'listing' : base;
}

/**
 * Slugs are public and stable, so every listing gets a short random suffix. The
 * name part stays readable while collisions are practically impossible.
 */
export function generateListingSlug(name: string): string {
  return `${slugBase(name)}-${randomBytes(4).toString('hex')}`;
}
