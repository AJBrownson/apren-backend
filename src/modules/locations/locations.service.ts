import type { Location, PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import { isNotFoundError, isUniqueViolation } from '../../lib/prisma-errors.js';
import type { AuditContext, AuditService } from '../admin/audit.service.js';
import type { AdminActor } from '../auth/auth.types.js';
import { LOCATION_SEED } from './locations.data.js';
import type {
  CreateLocationInput,
  ListLocationsQuery,
  UpdateLocationInput,
} from './locations.schemas.js';

export interface PublicLocationGroup {
  readonly state: string;
  readonly cities: string[];
}

export interface AdminLocationDto {
  readonly id: string;
  readonly state: string;
  readonly city: string;
}

function toDto(location: Location): AdminLocationDto {
  return { id: location.id, state: location.state, city: location.city };
}

/**
 * Locations module: owns the Location table (ARCHITECTURE.md 4). Every admin
 * mutation is audited by the admin module's AuditService in the same transaction.
 */
export class LocationsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  /** `GET /v1/locations`: states with their cities, both alphabetical. */
  async listPublic(): Promise<PublicLocationGroup[]> {
    const rows = await this.prisma.location.findMany({
      orderBy: [{ state: 'asc' }, { city: 'asc' }],
    });

    const groups = new Map<string, string[]>();
    for (const row of rows) {
      const cities = groups.get(row.state);
      if (cities === undefined) {
        groups.set(row.state, [row.city]);
      } else {
        cities.push(row.city);
      }
    }

    return [...groups.entries()].map(([state, cities]) => ({ state, cities }));
  }

  async listAdmin(query: ListLocationsQuery): Promise<AdminLocationDto[]> {
    const rows = await this.prisma.location.findMany({
      where: query.state === undefined ? {} : { state: query.state },
      orderBy: [{ state: 'asc' }, { city: 'asc' }],
    });
    return rows.map(toDto);
  }

  /**
   * Listings may only use a state/city pair from the maintained list (PRD LS-5).
   * The listings module owns its rows, so it asks this service instead of reading
   * Location directly (AGENTS.md rule 3).
   */
  async assertKnownPair(state: string, city: string): Promise<void> {
    const count = await this.prisma.location.count({ where: { state, city } });
    if (count === 0) {
      throw new AppError('VALIDATION_ERROR', 400, { reason: 'unknown_location' });
    }
  }

  async create(
    actor: AdminActor,
    input: CreateLocationInput,
    context: AuditContext = {},
  ): Promise<AdminLocationDto> {
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const row = await tx.location.create({ data: { state: input.state, city: input.city } });
        await this.audit.record(
          {
            actor,
            action: 'location.created',
            entityType: 'Location',
            entityId: row.id,
            diff: { state: row.state, city: row.city },
            context,
          },
          tx,
        );
        return row;
      });
      return toDto(created);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError('CONFLICT', 409, { reason: 'duplicate_location' });
      }
      throw error;
    }
  }

  async update(
    actor: AdminActor,
    locationId: string,
    input: UpdateLocationInput,
    context: AuditContext = {},
  ): Promise<AdminLocationDto> {
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const row = await tx.location.update({
          where: { id: locationId },
          data: {
            ...(input.state === undefined ? {} : { state: input.state }),
            ...(input.city === undefined ? {} : { city: input.city }),
          },
        });
        await this.audit.record(
          {
            actor,
            action: 'location.updated',
            entityType: 'Location',
            entityId: row.id,
            diff: { changes: input },
            context,
          },
          tx,
        );
        return row;
      });
      return toDto(updated);
    } catch (error) {
      if (isNotFoundError(error)) {
        throw new AppError('NOT_FOUND', 404, { reason: 'location_not_found' });
      }
      if (isUniqueViolation(error)) {
        throw new AppError('CONFLICT', 409, { reason: 'duplicate_location' });
      }
      throw error;
    }
  }

  async remove(
    actor: AdminActor,
    locationId: string,
    context: AuditContext = {},
  ): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const row = await tx.location.delete({ where: { id: locationId } });
        await this.audit.record(
          {
            actor,
            action: 'location.deleted',
            entityType: 'Location',
            entityId: row.id,
            diff: { state: row.state, city: row.city },
            context,
          },
          tx,
        );
      });
    } catch (error) {
      if (isNotFoundError(error)) {
        throw new AppError('NOT_FOUND', 404, { reason: 'location_not_found' });
      }
      throw error;
    }
  }

  /** Idempotent seed used by `npm run db:seed:locations`. */
  async seed(): Promise<{ inserted: number; total: number }> {
    const result = await this.prisma.location.createMany({
      data: LOCATION_SEED.map((row) => ({ state: row.state, city: row.city })),
      skipDuplicates: true,
    });
    const total = await this.prisma.location.count();
    return { inserted: result.count, total };
  }
}
