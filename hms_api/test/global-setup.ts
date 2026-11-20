/**
 * Menyiapkan database test sebelum seluruh test jalan:
 * buat database jika belum ada, kosongkan schema public, lalu jalankan semua prisma/migrations/<*>/migration.sql berurutan.
 * Tidak memakai Prisma CLI, jadi jalan di mana saja yang punya akses ke PostgreSQL.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import 'dotenv/config';
import pg from 'pg';
import { testDatabaseUrl } from './helpers/test-db.js';

export default async function setup(): Promise<void> {
  const url = testDatabaseUrl();
  if (!url) {
    console.warn('[test] DATABASE_URL tidak diset: test integrasi database dilewati');
    return;
  }

  const target = new URL(url);
  const dbName = target.pathname.replace(/^\//, '');
  const admin = new URL(url);
  admin.pathname = '/postgres';

  const adminClient = new pg.Client({ connectionString: admin.toString() });
  await adminClient.connect();
  const exists = await adminClient.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (exists.rowCount === 0) await adminClient.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
  await adminClient.end();

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    const migrationsDir = path.resolve(import.meta.dirname, '../prisma/migrations');
    const folders = readdirSync(migrationsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    for (const folder of folders) {
      await client.query(readFileSync(path.join(migrationsDir, folder, 'migration.sql'), 'utf8'));
    }
  } finally {
    await client.end();
  }
}
