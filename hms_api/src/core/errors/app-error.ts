/**
 * Error bisnis yang aman ditampilkan ke klien.
 * `code` dipakai aplikasi untuk logika dan terjemahan; pesan final diterjemahkan di lapisan i18n (langkah 0.3+).
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound = (message = 'Resource tidak ditemukan') =>
  new AppError(404, 'NOT_FOUND', message);
