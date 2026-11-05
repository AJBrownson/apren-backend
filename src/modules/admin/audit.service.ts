import type { Request } from 'express';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { Actor } from '../auth/auth.types.js';
import { auditActorIdOf, auditActorTypeOf } from '../auth/auth.types.js';

export interface AuditContext {
  readonly ip?: string | null;
  readonly requestId?: string | null;
}

export interface AuditRecordInput {
  /** `guest`, `partner`, `partner_staff` or `admin` actor, or `SYSTEM` for scripts and jobs. */
  readonly actor: Actor | 'SYSTEM';
  /** e.g. `settings.updated`, `listing.approved`, `booking.status_changed`. */
  readonly action: string;
  readonly entityType: string;
  readonly entityId?: string | null;
  readonly diff?: Prisma.InputJsonValue;
  readonly context?: AuditContext;
}

/** Collects the request metadata every admin mutation records (PA-4). */
export function auditContextFrom(req: Request): AuditContext {
  return { ip: req.ip ?? null, requestId: req.requestId ?? null };
}

/**
 * AuditLog is owned by the admin module (ARCHITECTURE.md 4). Callers pass their
 * transaction so the audit row commits or rolls back with the change it describes.
 */
export class AuditService {
  constructor(private readonly prisma: PrismaClient) {}

  async record(input: AuditRecordInput, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    const actor = input.actor;

    await client.auditLog.create({
      data: {
        actorType: actor === 'SYSTEM' ? 'SYSTEM' : auditActorTypeOf(actor),
        actorId: actor === 'SYSTEM' ? null : auditActorIdOf(actor),
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        ...(input.diff === undefined ? {} : { diff: input.diff }),
        ip: input.context?.ip ?? null,
        requestId: input.context?.requestId ?? null,
      },
    });
  }
}
