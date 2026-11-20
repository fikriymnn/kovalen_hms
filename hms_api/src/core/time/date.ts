/**
 * Tanggal tanpa jam (business date, tanggal menginap) disimpan sebagai DATE
 * dan di aplikasi direpresentasikan sebagai string "YYYY-MM-DD".
 */

/** Tanggal hari ini di zona waktu hotel, misal "2026-11-20". */
export function todayIn(timezone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(now);
}

/** "YYYY-MM-DD" → Date UTC tengah malam (format yang dipakai Prisma untuk kolom @db.Date). */
export function toDbDate(ymd: string): Date {
  return new Date(`${ymd}T00:00:00Z`);
}

/** Date dari kolom @db.Date → "YYYY-MM-DD". */
export function fromDbDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(ymd: string, days: number): string {
  const d = toDbDate(ymd);
  d.setUTCDate(d.getUTCDate() + days);
  return fromDbDate(d);
}
