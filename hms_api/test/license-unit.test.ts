import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { evaluateLicense } from '../src/core/license/license-evaluate.js';
import { signLicense, verifyLicense, type LicensePayload } from '../src/core/license/license-format.js';

const keys = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');

const base: LicensePayload = {
  v: 1,
  id: 'LIC-001',
  customer: 'PT Hotel Demo',
  organizationCode: 'KDG',
  properties: [{ code: 'HDK01', maxRooms: 60 }],
  model: 'SUBSCRIPTION',
  modules: ['FRONT_OFFICE', 'ACCOUNTING'],
  issuedAt: '2026-11-01T00:00:00.000Z',
  validFrom: '2026-11-01',
  expiresAt: '2027-10-31',
  graceDays: 14,
};

const evalAt = (payload: Partial<LicensePayload>, today: string, extra: { lastSeenAt?: Date; now?: Date } = {}) =>
  evaluateLicense({
    verified: verifyLicense(signLicense({ ...base, ...payload }, keys.privateKey), keys.publicKey),
    organizationCodes: ['KDG'],
    now: extra.now ?? new Date(`${today}T05:00:00Z`),
    today,
    lastSeenAt: extra.lastSeenAt ?? null,
  });

describe('format lisensi', () => {
  it('tanda tangan sah bisa diverifikasi, isinya utuh', () => {
    const raw = signLicense(base, keys.privateKey);
    expect(raw.startsWith('KHMS1.')).toBe(true);
    expect(verifyLicense(raw, keys.publicKey)).toEqual({ ok: true, payload: base });
  });

  it('menolak key lain, isi yang diubah, dan format rusak', () => {
    const raw = signLicense(base, keys.privateKey);
    expect(verifyLicense(raw, other.publicKey)).toEqual({ ok: false, reason: 'SIGNATURE' });

    const [p, body, sig] = raw.split('.') as [string, string, string];
    const tampered = JSON.parse(Buffer.from(body, 'base64url').toString());
    tampered.properties[0].maxRooms = 999;
    const forged = `${p}.${Buffer.from(JSON.stringify(tampered)).toString('base64url')}.${sig}`;
    expect(verifyLicense(forged, keys.publicKey)).toEqual({ ok: false, reason: 'SIGNATURE' });

    expect(verifyLicense('bukan-lisensi', keys.publicKey)).toEqual({ ok: false, reason: 'FORMAT' });
    expect(verifyLicense(`KHMS1.${body}.xxx`, keys.publicKey)).toEqual({ ok: false, reason: 'SIGNATURE' });
  });
});

describe('status lisensi', () => {
  it('subscription: valid → expiring → grace → expired', () => {
    expect(evalAt({}, '2027-01-01')).toMatchObject({ status: 'VALID', mode: 'FULL' });
    expect(evalAt({}, '2027-10-01')).toMatchObject({ status: 'EXPIRING', mode: 'FULL', daysLeft: 30 });
    expect(evalAt({}, '2027-10-31')).toMatchObject({ status: 'EXPIRING', daysLeft: 0 });
    expect(evalAt({}, '2027-11-01')).toMatchObject({ status: 'GRACE', mode: 'FULL', graceUntil: '2027-11-14' });
    expect(evalAt({}, '2027-11-14')).toMatchObject({ status: 'GRACE', mode: 'FULL' });
    expect(evalAt({}, '2027-11-15')).toMatchObject({ status: 'EXPIRED', mode: 'READ_ONLY', daysLeft: -15 });
  });

  it('perpetual: maintenance habis tetap jalan penuh', () => {
    expect(evalAt({ model: 'PERPETUAL' }, '2030-01-01')).toMatchObject({ status: 'MAINTENANCE_EXPIRED', mode: 'FULL' });
  });

  it('belum berlaku, tidak ada, organisasi lain', () => {
    expect(evalAt({}, '2026-10-31')).toMatchObject({ status: 'NOT_YET_VALID', mode: 'READ_ONLY' });
    expect(evaluateLicense({ verified: null, organizationCodes: ['KDG'], now: new Date(), today: '2027-01-01', lastSeenAt: null })).toMatchObject({
      status: 'NONE',
      mode: 'READ_ONLY',
    });
    expect(evalAt({ organizationCode: 'LAIN' }, '2027-01-01')).toMatchObject({ status: 'INVALID', reason: 'ORGANIZATION_MISMATCH' });
  });

  it('jam server dimundurkan lebih dari 12 jam → read-only', () => {
    const now = new Date('2027-01-01T05:00:00Z');
    expect(evalAt({}, '2027-01-01', { now, lastSeenAt: new Date('2027-01-01T15:00:00Z') })).toMatchObject({ status: 'VALID' });
    expect(evalAt({}, '2027-01-01', { now, lastSeenAt: new Date('2027-01-02T06:00:00Z') })).toMatchObject({ status: 'CLOCK_TAMPERED', mode: 'READ_ONLY' });
  });
});
