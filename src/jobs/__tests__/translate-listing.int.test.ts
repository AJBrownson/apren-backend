import { beforeEach, describe, expect, it } from 'vitest';
import { stayListing } from '../../../test/factories/index.js';
import { createTestContext } from '../../../test/helpers/app.js';
import { FakeOpenAI } from '../../providers/openai/openai.fake.js';
import { createJobDefinitions } from '../definitions.js';

const ctx = createTestContext();

beforeEach(() => {
  if (ctx.providers.openai instanceof FakeOpenAI) {
    ctx.providers.openai.reset();
  }
});

function translateJob() {
  if (!(ctx.providers.openai instanceof FakeOpenAI)) {
    throw new Error('tests must run with the fake OpenAI provider');
  }
  const openai = ctx.providers.openai;
  const definitions = createJobDefinitions({
    prisma: ctx.prisma,
    providers: ctx.providers,
    audit: ctx.services.audit,
    model: 'test-model',
  });
  const job = definitions.find((definition) => definition.name === 'translate-listing');
  if (job === undefined) {
    throw new Error('translate-listing is not registered');
  }
  return { job, openai };
}

const english = {
  locale: 'en' as const,
  name: 'Ada Garden Suites',
  description: 'A quiet garden stay a short drive from the airport.',
};

describe('translate-listing job', () => {
  it('writes a machine Pidgin draft and audits it as SYSTEM', async () => {
    const listing = await stayListing({
      status: 'PENDING_REVIEW',
      translations: [english],
    });
    const { job, openai } = translateJob();
    openai.queueTranslation({
      name: 'Ada Garden Suites',
      description: 'Na quiet garden place wey dey near airport.',
    });

    await job.handler({ listingId: listing.id });

    const row = await ctx.prisma.listingTranslation.findUniqueOrThrow({
      where: { listingId_locale: { listingId: listing.id, locale: 'pcm' } },
    });
    expect(row).toMatchObject({
      name: 'Ada Garden Suites',
      description: 'Na quiet garden place wey dey near airport.',
      isMachineTranslated: true,
      reviewedAt: null,
    });
    expect(openai.translationInputs).toEqual([
      { name: english.name, description: english.description },
    ]);

    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'listing.translation_drafted', entityId: listing.id },
    });
    expect(audit).toMatchObject({ actorType: 'SYSTEM' });
  });

  it('is idempotent when run twice', async () => {
    const listing = await stayListing({
      status: 'PENDING_REVIEW',
      translations: [english],
    });
    const { job, openai } = translateJob();
    openai.queueTranslation({
      name: 'Ada Garden Suites',
      description: 'Na quiet garden place wey dey near airport.',
    });
    openai.queueTranslation({
      name: 'Ada Garden Suites',
      description: 'Na quiet garden place wey dey near airport.',
    });

    await job.handler({ listingId: listing.id });
    await job.handler({ listingId: listing.id });

    const rows = await ctx.prisma.listingTranslation.findMany({
      where: { listingId: listing.id, locale: 'pcm' },
    });
    expect(rows).toHaveLength(1);
    expect(openai.translationInputs).toHaveLength(2);
  });

  it('never overwrites a human-written Pidgin row', async () => {
    const listing = await stayListing({
      status: 'PENDING_REVIEW',
      translations: [
        english,
        {
          locale: 'pcm',
          name: 'Human Pidgin',
          description: 'A person wrote this Pidgin description.',
          isMachineTranslated: false,
        },
      ],
    });
    const { job, openai } = translateJob();

    await job.handler({ listingId: listing.id });

    expect(openai.translationInputs).toHaveLength(0);
    const row = await ctx.prisma.listingTranslation.findUniqueOrThrow({
      where: { listingId_locale: { listingId: listing.id, locale: 'pcm' } },
    });
    expect(row.name).toBe('Human Pidgin');
  });

  it('never overwrites an already reviewed machine row', async () => {
    const listing = await stayListing({
      status: 'PENDING_REVIEW',
      translations: [
        english,
        {
          locale: 'pcm',
          name: 'Reviewed Pidgin',
          description: 'An admin reviewed this machine draft.',
          isMachineTranslated: true,
          reviewedAt: new Date(),
        },
      ],
    });
    const { job, openai } = translateJob();

    await job.handler({ listingId: listing.id });

    expect(openai.translationInputs).toHaveLength(0);
  });

  it('replaces an unreviewed machine draft after the English text changes', async () => {
    const listing = await stayListing({
      status: 'PENDING_REVIEW',
      translations: [
        english,
        {
          locale: 'pcm',
          name: 'Old Machine',
          description: 'Old machine description that is now stale.',
          isMachineTranslated: true,
        },
      ],
    });
    const { job, openai } = translateJob();
    openai.queueTranslation({
      name: 'Fresh Machine',
      description: 'Fresh machine description after the edit.',
    });

    await job.handler({ listingId: listing.id });

    const row = await ctx.prisma.listingTranslation.findUniqueOrThrow({
      where: { listingId_locale: { listingId: listing.id, locale: 'pcm' } },
    });
    expect(row).toMatchObject({ name: 'Fresh Machine', isMachineTranslated: true });
  });

  it('skips a listing without English text, a deleted listing and a missing listing', async () => {
    const noEnglish = await stayListing({ status: 'PENDING_REVIEW', translations: [] });
    const deleted = await stayListing({
      status: 'PENDING_REVIEW',
      deletedAt: new Date(),
      translations: [english],
    });
    const { job, openai } = translateJob();

    await job.handler({ listingId: noEnglish.id });
    await job.handler({ listingId: deleted.id });
    await job.handler({ listingId: '00000000-0000-4000-8000-000000000000' });

    expect(openai.translationInputs).toHaveLength(0);
  });

  it('rejects invalid model output without writing a row', async () => {
    const listing = await stayListing({
      status: 'PENDING_REVIEW',
      translations: [english],
    });
    const { job, openai } = translateJob();
    openai.queueTranslation({ name: '', description: 'too short' });

    await expect(job.handler({ listingId: listing.id })).rejects.toThrow();

    const row = await ctx.prisma.listingTranslation.findUnique({
      where: { listingId_locale: { listingId: listing.id, locale: 'pcm' } },
    });
    expect(row).toBeNull();
  });

  it('rejects an invalid job payload', async () => {
    const { job } = translateJob();

    await expect(job.handler({ listingId: 'not-a-uuid' })).rejects.toThrow();
  });
});
