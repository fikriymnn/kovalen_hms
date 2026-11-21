/**
 * Format file lisensi Kovalen HMS: KHMS1.<payload base64url>.<tanda tangan base64url>
 * Payload JSON ditandatangani Ed25519 oleh Kovalen Cloud Hub (private key tidak pernah
 * ada di server hotel). Server hotel hanya memegang public key, sehingga bisa memverifikasi
 * lisensi tanpa internet, tapi tidak bisa membuat atau mengubahnya.
 */
import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { z } from 'zod';

export const LICENSE_PREFIX = 'KHMS1';

/**
 * Key KHUSUS PENGEMBANGAN. Server production menolak public key ini (lihat env.ts),
 * jadi lisensi yang ditandatangani dengan private key dev tidak pernah berlaku di hotel.
 */
export const DEV_LICENSE_PUBLIC_KEY = 'XnAozY9ZI3RiN2M1ITIlczLm6r7kHkzT58pCEpCs9-4';
export const DEV_LICENSE_PRIVATE_KEY = 'oA32qF6K9UMtc4rUnbXSroN84I9gWUzXfOaV0h7CAHo';

export const LICENSE_MODELS = ['SUBSCRIPTION', 'PERPETUAL'] as const;
export type LicenseModel = (typeof LICENSE_MODELS)[number];

/** Modul yang bisa dilisensikan (dipakai bertahap di Fase 1+). */
export const LICENSE_MODULES = ['FRONT_OFFICE', 'HOUSEKEEPING', 'POS', 'ACCOUNTING', 'INVENTORY', 'CHANNEL_MANAGER', 'BOOKING_ENGINE'] as const;

const ymd = z.iso.date();

export const licensePayloadSchema = z.object({
  v: z.literal(1),
  /** ID lisensi dari Cloud Hub */
  id: z.string().min(1).max(64),
  customer: z.string().min(1).max(200),
  organizationCode: z.string().min(1).max(20),
  properties: z.array(z.object({ code: z.string().min(1).max(20), maxRooms: z.number().int().positive() })).min(1),
  model: z.enum(LICENSE_MODELS),
  modules: z.array(z.enum(LICENSE_MODULES)),
  issuedAt: z.iso.datetime(),
  validFrom: ymd,
  /** Subscription: akhir masa langganan. Perpetual: akhir masa maintenance. Inklusif. */
  expiresAt: ymd,
  /** Masa tenggang setelah subscription berakhir (hari) */
  graceDays: z.number().int().min(0).max(90).default(14),
});

export type LicensePayload = z.infer<typeof licensePayloadSchema>;

const b64 = (buf: Buffer) => buf.toString('base64url');

export function publicKeyFrom(raw: string): KeyObject {
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw }, format: 'jwk' });
}

export function privateKeyFrom(publicRaw: string, privateRaw: string): KeyObject {
  return createPrivateKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicRaw, d: privateRaw }, format: 'jwk' });
}

export function signLicense(payload: LicensePayload, privateKey: KeyObject): string {
  const body = b64(Buffer.from(JSON.stringify(licensePayloadSchema.parse(payload))));
  const signature = sign(null, Buffer.from(`${LICENSE_PREFIX}.${body}`), privateKey);
  return `${LICENSE_PREFIX}.${body}.${b64(signature)}`;
}

export type VerifyResult = { ok: true; payload: LicensePayload } | { ok: false; reason: 'FORMAT' | 'SIGNATURE' | 'PAYLOAD' };

export function verifyLicense(raw: string, publicKey: KeyObject): VerifyResult {
  const parts = raw.trim().split('.');
  if (parts.length !== 3 || parts[0] !== LICENSE_PREFIX) return { ok: false, reason: 'FORMAT' };
  const [prefix, body, signature] = parts as [string, string, string];
  let valid: boolean;
  try {
    valid = verify(null, Buffer.from(`${prefix}.${body}`), publicKey, Buffer.from(signature, 'base64url'));
  } catch {
    return { ok: false, reason: 'SIGNATURE' };
  }
  if (!valid) return { ok: false, reason: 'SIGNATURE' };
  try {
    const parsed = licensePayloadSchema.safeParse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')));
    return parsed.success ? { ok: true, payload: parsed.data } : { ok: false, reason: 'PAYLOAD' };
  } catch {
    return { ok: false, reason: 'PAYLOAD' };
  }
}
