/**
 * Penilaian status lisensi (fungsi murni, mudah diuji).
 *
 *   VALID / EXPIRING (≤30 hari)            → FULL
 *   Subscription lewat, masih masa tenggang → GRACE, FULL
 *   Subscription lewat masa tenggang        → EXPIRED, READ_ONLY
 *   Perpetual lewat masa maintenance        → MAINTENANCE_EXPIRED, FULL (hanya update & support berhenti)
 *   Tidak ada / tidak sah / belum berlaku    → READ_ONLY
 *   Jam server mundur jauh                   → CLOCK_TAMPERED, READ_ONLY
 *
 * READ_ONLY: data, laporan dan export tetap bisa dibuka; transaksi baru ditolak.
 */
import { addDays } from '../time/date.js';
import type { LicensePayload, VerifyResult } from './license-format.js';

export const EXPIRING_WARNING_DAYS = 30;
/** Toleransi jam mundur (koreksi zona waktu, sinkron NTP) sebelum dianggap manipulasi */
export const CLOCK_TOLERANCE_MS = 12 * 60 * 60 * 1000;

export type LicenseStatus =
  | 'VALID'
  | 'EXPIRING'
  | 'GRACE'
  | 'EXPIRED'
  | 'MAINTENANCE_EXPIRED'
  | 'NOT_YET_VALID'
  | 'NONE'
  | 'INVALID'
  | 'CLOCK_TAMPERED';

export type LicenseMode = 'FULL' | 'READ_ONLY';

export interface LicenseEvaluation {
  status: LicenseStatus;
  mode: LicenseMode;
  reason?: string;
  payload?: LicensePayload;
  /** Sisa hari sampai expiresAt (negatif bila lewat) */
  daysLeft?: number;
  graceUntil?: string;
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export function evaluateLicense(input: {
  verified: VerifyResult | null;
  organizationCodes: string[];
  now: Date;
  today: string;
  lastSeenAt: Date | null;
}): LicenseEvaluation {
  const { verified, now, today, lastSeenAt } = input;
  if (!verified) return { status: 'NONE', mode: 'READ_ONLY' };
  if (!verified.ok) return { status: 'INVALID', mode: 'READ_ONLY', reason: verified.reason };
  const payload = verified.payload;
  if (!input.organizationCodes.includes(payload.organizationCode)) {
    return { status: 'INVALID', mode: 'READ_ONLY', reason: 'ORGANIZATION_MISMATCH', payload };
  }
  if (lastSeenAt && now.getTime() < lastSeenAt.getTime() - CLOCK_TOLERANCE_MS) {
    return { status: 'CLOCK_TAMPERED', mode: 'READ_ONLY', payload };
  }
  if (today < payload.validFrom) return { status: 'NOT_YET_VALID', mode: 'READ_ONLY', payload };

  const daysLeft = daysBetween(today, payload.expiresAt);
  if (daysLeft >= 0) {
    return { status: daysLeft <= EXPIRING_WARNING_DAYS ? 'EXPIRING' : 'VALID', mode: 'FULL', payload, daysLeft };
  }
  if (payload.model === 'PERPETUAL') return { status: 'MAINTENANCE_EXPIRED', mode: 'FULL', payload, daysLeft };

  const graceUntil = addDays(payload.expiresAt, payload.graceDays);
  if (today <= graceUntil) return { status: 'GRACE', mode: 'FULL', payload, daysLeft, graceUntil };
  return { status: 'EXPIRED', mode: 'READ_ONLY', payload, daysLeft, graceUntil };
}
