/**
 * Database test terpisah: <nama database>_test, dibuat ulang dari file migrasi setiap kali test jalan.
 * Sumber URL: TEST_DATABASE_URL, atau DATABASE_URL dengan akhiran _test pada nama database.
 * Tanpa keduanya, test integrasi database dilewati.
 */
export function testDatabaseUrl(): string | undefined {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const base = process.env.DATABASE_URL;
  if (!base) return undefined;
  const url = new URL(base);
  const name = url.pathname.replace(/^\//, '');
  if (!name.endsWith('_test')) url.pathname = `/${name}_test`;
  return url.toString();
}
