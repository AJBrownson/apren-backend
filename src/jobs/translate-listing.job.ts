import { z } from 'zod';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { logger } from '../lib/logger.js';
import type { Providers } from '../providers/index.js';
import type { AuditService } from '../modules/admin/audit.service.js';
import type { JobDefinition } from './registry.js';

export interface TranslateListingDeps {
  readonly prisma: PrismaClient;
  readonly providers: Providers;
  readonly audit: AuditService;
  readonly model: string;
}

const payloadSchema = z.object({ listingId: z.uuid() }).strict();

/**
 * The OpenAI response is untrusted. It must be plain text in the same shape as the
 * English row before any of it can reach the database.
 */
const translationDraftSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    description: z.string().trim().min(10).max(5_000),
  })
  .strict();

/**
 * Drafts the Pidgin translation for a submitted listing. The job is idempotent:
 * a human-written or admin-reviewed Pidgin row is never overwritten, and running
 * twice leaves exactly one `pcm` row.
 */
export function createTranslateListingJob(deps: TranslateListingDeps): JobDefinition {
  return {
    name: 'translate-listing',
    handler: async (raw: unknown) => {
      const { listingId } = payloadSchema.parse(raw);

      const listing = await deps.prisma.listing.findUnique({
        where: { id: listingId },
        include: { translations: true },
      });

      if (listing === null || listing.deletedAt !== null) {
        return;
      }

      const english = listing.translations.find((row) => row.locale === 'en');
      if (
        english === undefined ||
        english.name.trim() === '' ||
        english.description.trim() === ''
      ) {
        logger.warn({ listingId }, 'translate-listing skipped: no English text');
        return;
      }

      const pidgin = listing.translations.find((row) => row.locale === 'pcm');
      if (
        pidgin !== undefined &&
        (!pidgin.isMachineTranslated || pidgin.reviewedAt !== null)
      ) {
        // A human wrote it, or an admin already reviewed the machine draft.
        return;
      }

      const rawDraft = await deps.providers.openai.draftPidginTranslation({
        name: english.name,
        description: english.description,
      });
      const draft = translationDraftSchema.parse(rawDraft);

      await deps.prisma.$transaction(async (tx) => {
        const current = await tx.listingTranslation.findUnique({
          where: { listingId_locale: { listingId, locale: 'pcm' } },
        });
        if (
          current !== null &&
          (!current.isMachineTranslated || current.reviewedAt !== null)
        ) {
          return;
        }

        await tx.listingTranslation.upsert({
          where: { listingId_locale: { listingId, locale: 'pcm' } },
          create: {
            listingId,
            locale: 'pcm',
            name: draft.name,
            description: draft.description,
            isMachineTranslated: true,
          },
          update: {
            name: draft.name,
            description: draft.description,
            isMachineTranslated: true,
            reviewedAt: null,
          },
        });

        await deps.audit.record(
          {
            actor: 'SYSTEM',
            action: 'listing.translation_drafted',
            entityType: 'Listing',
            entityId: listingId,
            diff: {
              locale: 'pcm',
              model: deps.model,
              isMachineTranslated: true,
            } as Prisma.InputJsonValue,
          },
          tx,
        );
      });
    },
  };
}
