import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { logger } from '../../lib/logger.js';
import { clock } from '../../lib/time.js';
import type { AuditContext, AuditService } from '../admin/audit.service.js';
import type { AdminActor } from '../auth/auth.types.js';
import {
  DEFAULT_SETTINGS,
  isSettingKey,
  SETTINGS,
  type SettingKey,
  type SettingsMap,
} from './settings.registry.js';

/** ARCHITECTURE.md 15: settings are cached in memory for 60 seconds. */
export const SETTINGS_CACHE_TTL_MS = 60_000;

const instances = new Set<SettingsService>();

/**
 * Drops the cache on every live SettingsService. Tests call this between cases so a
 * cached value cannot leak across tests; a manual refresh tool can reuse it.
 */
export function resetSettingsCaches(): void {
  for (const instance of instances) {
    instance.invalidate();
  }
}

export interface SettingsServiceOptions {
  /** Tests shorten this; production uses the documented 60 seconds. */
  readonly ttlMs?: number;
}

function readStoredValue<K extends SettingKey>(key: K, value: unknown): SettingsMap[K] {
  const parsed = SETTINGS[key].schema.safeParse(value);
  if (!parsed.success) {
    logger.warn({ key }, 'ignoring invalid AppSetting value; using the default');
    return DEFAULT_SETTINGS[key];
  }
  return parsed.data as SettingsMap[K];
}

/**
 * Reads and writes AppSetting with a short in-memory cache. Values are validated on
 * write and re-validated on read; an invalid row never reaches business logic.
 */
export class SettingsService {
  private cache: { readonly values: SettingsMap; readonly expiresAt: number } | null = null;
  private readonly ttlMs: number;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
    options: SettingsServiceOptions = {},
  ) {
    this.ttlMs = options.ttlMs ?? SETTINGS_CACHE_TTL_MS;
    instances.add(this);
  }

  async getAll(): Promise<SettingsMap> {
    const now = clock.now().getTime();
    if (this.cache !== null && now < this.cache.expiresAt) {
      return this.cache.values;
    }

    const rows = await this.prisma.appSetting.findMany({ select: { key: true, value: true } });
    const values: Record<string, unknown> = { ...DEFAULT_SETTINGS };

    for (const row of rows) {
      if (!isSettingKey(row.key)) {
        logger.warn({ key: row.key }, 'ignoring unknown AppSetting key');
        continue;
      }
      const parsed = SETTINGS[row.key].schema.safeParse(row.value);
      if (!parsed.success) {
        logger.warn({ key: row.key }, 'ignoring invalid AppSetting value; using the default');
        continue;
      }
      values[row.key] = parsed.data;
    }

    const merged = values as SettingsMap;
    this.cache = { values: merged, expiresAt: now + this.ttlMs };
    return merged;
  }

  async get<K extends SettingKey>(key: K): Promise<SettingsMap[K]> {
    const all = await this.getAll();
    return all[key];
  }

  /**
   * Validates and stores one setting, and writes the admin audit row in the same
   * transaction (PA-4, PA-5). Throws a `ZodError` for an invalid value.
   */
  async update<K extends SettingKey>(
    key: K,
    value: unknown,
    actor: AdminActor,
    context: AuditContext = {},
  ): Promise<SettingsMap[K]> {
    const parsed = SETTINGS[key].schema.parse(value) as SettingsMap[K];

    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.appSetting.findUnique({ where: { key } });
      const before: SettingsMap[K] =
        existing === null ? DEFAULT_SETTINGS[key] : readStoredValue(key, existing.value);

      await tx.appSetting.upsert({
        where: { key },
        create: {
          key,
          value: parsed as Prisma.InputJsonValue,
          updatedByAdminId: actor.admin.id,
        },
        update: {
          value: parsed as Prisma.InputJsonValue,
          updatedByAdminId: actor.admin.id,
        },
      });

      await this.audit.record(
        {
          actor,
          action: 'settings.updated',
          entityType: 'AppSetting',
          entityId: key,
          diff: { key, before, after: parsed } as Prisma.InputJsonValue,
          context,
        },
        tx,
      );
    });

    this.invalidate();
    return parsed;
  }

  invalidate(): void {
    this.cache = null;
  }
}
