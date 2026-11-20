/**
 * Error bisnis yang aman ditampilkan ke klien.
 * `code` dipakai aplikasi untuk logika dan diterjemahkan lewat katalog i18n (src/core/i18n/messages.ts);
 * `message` hanya cadangan jika kode belum ada di katalog.
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string = code,
    public readonly details?: unknown,
    public readonly params?: Record<string, string | number>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound = (message = 'Resource tidak ditemukan') => new AppError(404, 'NOT_FOUND', message);
export const unauthenticated = (code = 'UNAUTHENTICATED') => new AppError(401, code);
