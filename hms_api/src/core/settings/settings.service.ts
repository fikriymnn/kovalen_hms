import type { Prisma } from '../../generated/prisma/client.js';
import { recordAudit } from '../audit/audit.service.js';
import { newId } from '../db/id.js';
import type { Db } from '../db/prisma.js';
import { AppError } from '../errors/app-error.js';
import { SETTING_CATALOG, type SettingDef } from './catalog.js';

type Reader = Pick<Db, 'settingValue'>;

export interface SettingView {
  key: string;
  group: string;
  label: { id: string; en: string };
  description?: { id: string; en: string };
  value: unknown;
  default: unknown;
  isDefault: boolean;
  updatedAt: Date | null;
}

/**
 * Ambil nilai setting bertipe untuk hotel. Bila tidak pernah diubah, atau nilai tersimpan
 * tidak lagi cocok dengan skema (katalog berubah), dipakai default.
 */
export async function getSetting<T>(db: Reader, propertyId: string, def: SettingDef<T>): Promise<T> {
  const row = await db.settingValue.findUnique({ where: { propertyId_key: { propertyId, key: def.key } } });
  if (!row) return def.default;
  const parsed = def.schema.safeParse(row.value);
  return parsed.success ? parsed.data : def.default;
}

export function findDef(key: string): SettingDef {
  const d = SETTING_CATALOG.get(key);
  if (!d) throw new AppError(404, 'SETTING_NOT_FOUND', undefined, { key });
  return d;
}

export interface SettingActor {
  propertyId: string;
  userId: string;
  deviceId: string | null;
  ip?: string | undefined;
}

export class SettingsService {
  constructor(private readonly db: Db) {}

  async list(propertyId: string, group?: string): Promise<SettingView[]> {
    const rows = await this.db.settingValue.findMany({ where: { propertyId } });
    const byKey = new Map(rows.map((r) => [r.key, r]));
    return [...SETTING_CATALOG.values()].filter((d) => !group || d.group === group).map((d) => this.view(d, byKey.get(d.key)));
  }

  async get(propertyId: string, key: string): Promise<SettingView> {
    const d = findDef(key);
    const row = await this.db.settingValue.findUnique({ where: { propertyId_key: { propertyId, key } } });
    return this.view(d, row ?? undefined);
  }

  /** Simpan nilai baru. `null` berarti kembali ke default. */
  async set(actor: SettingActor, key: string, rawValue: unknown): Promise<SettingView> {
    const d = findDef(key);
    const resetToDefault = rawValue === null;
    const value = resetToDefault ? undefined : d.schema.parse(rawValue);
    const { propertyId } = actor;

    await this.db.$transaction(async (tx) => {
      const current = await tx.settingValue.findUnique({ where: { propertyId_key: { propertyId, key } } });
      const oldValue = current ? current.value : null;
      const newValue = (resetToDefault ? d.default : value) as Prisma.InputJsonValue;
      const unchanged = resetToDefault ? !current : !!current && JSON.stringify(current.value) === JSON.stringify(newValue);
      if (unchanged) return;

      if (resetToDefault) {
        if (current) await tx.settingValue.delete({ where: { propertyId_key: { propertyId, key } } });
      } else {
        await tx.settingValue.upsert({
          where: { propertyId_key: { propertyId, key } },
          create: { propertyId, key, value: newValue, updatedBy: actor.userId },
          update: { value: newValue, updatedBy: actor.userId },
        });
      }
      await tx.settingHistory.create({
        data: {
          id: newId(),
          propertyId,
          key,
          oldValue: (oldValue ?? d.default) as Prisma.InputJsonValue,
          newValue,
          changedBy: actor.userId,
        },
      });
      await recordAudit(tx, {
        category: 'DATA',
        action: resetToDefault ? 'setting.reset' : 'setting.update',
        propertyId,
        userId: actor.userId,
        deviceId: actor.deviceId,
        entity: 'setting',
        entityId: key,
        before: { value: (oldValue ?? d.default) as Prisma.InputJsonValue },
        after: { value: newValue },
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
    });
    return this.get(propertyId, key);
  }

  async history(propertyId: string, key: string, limit = 50) {
    findDef(key);
    return this.db.settingHistory.findMany({
      where: { propertyId, key },
      orderBy: { changedAt: 'desc' },
      take: limit,
    });
  }

  private view(d: SettingDef, row?: { value: unknown; updatedAt: Date }): SettingView {
    const parsed = row ? d.schema.safeParse(row.value) : undefined;
    const isDefault = !parsed?.success;
    return {
      key: d.key,
      group: d.group,
      label: d.label,
      ...(d.description ? { description: d.description } : {}),
      value: isDefault ? d.default : parsed!.data,
      default: d.default,
      isDefault,
      updatedAt: row && !isDefault ? row.updatedAt : null,
    };
  }
}
