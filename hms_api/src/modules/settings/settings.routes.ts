import { Router, type Request } from 'express';
import { queueEvent } from '../../core/events/event-bus.js';
import type { AccessService } from '../../core/auth/access.js';
import { authOf, propertyOf, requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { recordAudit } from '../../core/audit/audit.service.js';
import { getBusinessDate } from '../../core/business-date/business-date.service.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { DOC_TYPES, DOC_TYPE_KEYS, numberingKey, type DocType } from '../../core/numbering/doc-types.js';
import { checkFormat, periodKey, renderNumber, type NumberFormat } from '../../core/numbering/format.js';
import { peekNextSeq } from '../../core/numbering/numbering.service.js';
import { SettingsService, type SettingActor } from '../../core/settings/settings.service.js';
import {
  docTypeParamSchema,
  previewBodySchema,
  putNextNumberBodySchema,
  putNumberingBodySchema,
  putSettingBodySchema,
  settingKeyParamSchema,
  settingListQuerySchema,
} from './settings.schema.js';

const actorOf = (req: Request): SettingActor => {
  const auth = authOf(req);
  return { propertyId: propertyOf(req).propertyId, userId: auth.userId, deviceId: auth.deviceId, ip: req.ip };
};

export function settingsRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  const service = new SettingsService(db);

  router.get('/', requirePermission('setting', 'read'), async (req, res) => {
    const { group } = settingListQuerySchema.parse(req.query);
    res.json(await service.list(propertyOf(req).propertyId, group));
  });
  router.get('/:key', requirePermission('setting', 'read'), async (req, res) => {
    res.json(await service.get(propertyOf(req).propertyId, settingKeyParamSchema.parse(req.params).key));
  });
  router.get('/:key/history', requirePermission('setting', 'read'), async (req, res) => {
    res.json(await service.history(propertyOf(req).propertyId, settingKeyParamSchema.parse(req.params).key));
  });
  router.put('/:key', requirePermission('setting', 'update'), async (req, res) => {
    const { key } = settingKeyParamSchema.parse(req.params);
    const { value } = putSettingBodySchema.parse(req.body);
    const actor = actorOf(req);
    const result = await service.set(actor, key, value);
    queueEvent(res, { type: 'setting.updated', propertyId: actor.propertyId, feature: 'setting', payload: { key } });
    res.json(result);
  });
  router.delete('/:key', requirePermission('setting', 'update'), async (req, res) => {
    const actor = actorOf(req);
    const { key } = settingKeyParamSchema.parse(req.params);
    const result = await service.set(actor, key, null);
    queueEvent(res, { type: 'setting.updated', propertyId: actor.propertyId, feature: 'setting', payload: { key } });
    res.json(result);
  });
  return router;
}

export function numberingRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  const service = new SettingsService(db);

  const context = async (propertyId: string) => {
    const [bd, property] = await Promise.all([
      getBusinessDate(db, propertyId),
      db.property.findUniqueOrThrow({ where: { id: propertyId }, select: { code: true } }),
    ]);
    return { businessDate: bd.businessDate, propertyCode: property.code };
  };

  const view = async (propertyId: string, docType: DocType, ctx: { businessDate: string; propertyCode: string }) => {
    const s = await service.get(propertyId, numberingKey(docType));
    const format = s.value as NumberFormat;
    const period = periodKey(format.reset, ctx.businessDate);
    const nextNumber = await peekNextSeq(db, propertyId, docType, period);
    return {
      docType,
      label: DOC_TYPES[docType].label,
      format,
      isDefault: s.isDefault,
      period,
      nextNumber,
      nextPreview: renderNumber(format, { ...ctx, seq: nextNumber }),
    };
  };

  router.get('/', requirePermission('setting', 'read'), async (req, res) => {
    const propertyId = propertyOf(req).propertyId;
    const ctx = await context(propertyId);
    res.json(await Promise.all(DOC_TYPE_KEYS.map((d) => view(propertyId, d, ctx))));
  });

  // Uji format sebelum disimpan (untuk layar pengaturan)
  router.post('/preview', requirePermission('setting', 'read'), async (req, res) => {
    const body = previewBodySchema.parse(req.body);
    const problem = checkFormat(body);
    if (problem) {
      res.json({ valid: false, error: problem });
      return;
    }
    const ctx = await context(propertyOf(req).propertyId);
    res.json({ valid: true, example: renderNumber(body, { ...ctx, seq: body.seq }), period: periodKey(body.reset, ctx.businessDate) });
  });

  router.get('/:docType', requirePermission('setting', 'read'), async (req, res) => {
    const propertyId = propertyOf(req).propertyId;
    res.json(await view(propertyId, docTypeParamSchema.parse(req.params).docType, await context(propertyId)));
  });

  router.put('/:docType', requirePermission('setting', 'update'), async (req, res) => {
    const { docType } = docTypeParamSchema.parse(req.params);
    const format = putNumberingBodySchema.parse(req.body);
    const actor = actorOf(req);
    await service.set(actor, numberingKey(docType), format);
    queueEvent(res, { type: 'numbering.updated', propertyId: actor.propertyId, feature: 'setting', payload: { docType } });
    res.json(await view(actor.propertyId, docType, await context(actor.propertyId)));
  });

  router.delete('/:docType', requirePermission('setting', 'update'), async (req, res) => {
    const { docType } = docTypeParamSchema.parse(req.params);
    const actor = actorOf(req);
    await service.set(actor, numberingKey(docType), null);
    queueEvent(res, { type: 'numbering.updated', propertyId: actor.propertyId, feature: 'setting', payload: { docType } });
    res.json(await view(actor.propertyId, docType, await context(actor.propertyId)));
  });

  // Lanjutkan nomor dari sistem lama untuk periode berjalan. Hanya boleh naik.
  router.put('/:docType/next-number', requirePermission('setting', 'update'), async (req, res) => {
    const { docType } = docTypeParamSchema.parse(req.params);
    const { nextNumber } = putNextNumberBodySchema.parse(req.body);
    const actor = actorOf(req);
    const ctx = await context(actor.propertyId);
    const current = await view(actor.propertyId, docType, ctx);
    const { period } = current;

    await db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ next_number: number }[]>`
        INSERT INTO document_sequences (property_id, doc_type, period, next_number, updated_at)
        VALUES (${actor.propertyId}::uuid, ${docType}, ${period}, ${nextNumber}, now())
        ON CONFLICT (property_id, doc_type, period)
        DO UPDATE SET next_number = EXCLUDED.next_number, updated_at = now()
        WHERE document_sequences.next_number <= EXCLUDED.next_number
        RETURNING next_number`;
      if (rows.length === 0) {
        throw new AppError(409, 'NEXT_NUMBER_TOO_LOW', undefined, { current: current.nextNumber }, { current: current.nextNumber });
      }
      await recordAudit(tx, {
        category: 'DATA',
        action: 'numbering.set_next',
        propertyId: actor.propertyId,
        userId: actor.userId,
        deviceId: actor.deviceId,
        entity: 'document_sequence',
        entityId: `${docType}:${period}`,
        before: { nextNumber: current.nextNumber },
        after: { nextNumber },
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
    });
    queueEvent(res, { type: 'numbering.updated', propertyId: actor.propertyId, feature: 'setting', payload: { docType } });
    res.json(await view(actor.propertyId, docType, ctx));
  });

  return router;
}

export function businessDateRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  router.get('/', requirePermission('business_date', 'read'), async (req, res) => {
    res.json(await getBusinessDate(db, propertyOf(req).propertyId));
  });
  return router;
}
