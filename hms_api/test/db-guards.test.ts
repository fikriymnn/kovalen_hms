/**
 * Test integrasi pengaman database (migrasi db_guards).
 * Memakai database test (lihat test/helpers/test-db.ts). Setiap test berjalan di dalam transaksi yang di-ROLLBACK.
 */
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '../src/core/db/id.js';
import { testDatabaseUrl } from './helpers/test-db.js';

const databaseUrl = testDatabaseUrl();

describe.skipIf(!databaseUrl)('pengaman database (db_guards)', () => {
  let pool: pg.Pool;

  beforeAll(() => {
    pool = new pg.Pool({ connectionString: databaseUrl, max: 4 });
  });
  afterAll(async () => {
    await pool.end();
  });

  /** Jalankan fn di dalam transaksi berisi properti + 2 akun, lalu selalu ROLLBACK. */
  async function inTx(fn: (c: pg.PoolClient, f: Fixture) => Promise<void>): Promise<void> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const fixture = await createFixture(client);
      await fn(client, fixture);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }

  type Fixture = { propertyId: string; userId: string; cash: string; revenue: string };

  async function createFixture(c: pg.PoolClient): Promise<Fixture> {
    const orgId = newId();
    const propertyId = newId();
    const cash = newId();
    const revenue = newId();
    const suffix = orgId.slice(-8);
    await c.query(`INSERT INTO organizations (id, code, name, updated_at) VALUES ($1, $2, 'Test Org', now())`, [orgId, `T${suffix}`]);
    await c.query(
      `INSERT INTO properties (id, organization_id, code, name, updated_at) VALUES ($1, $2, $3, 'Test Hotel', now())`,
      [propertyId, orgId, `P${suffix}`],
    );
    await c.query(
      `INSERT INTO accounts (id, property_id, code, name, type, normal_balance, updated_at)
       VALUES ($1, $3, '1100', '{"id":"Kas","en":"Cash"}', 'ASSET', 'DEBIT', now()),
              ($2, $3, '4100', '{"id":"Kamar","en":"Rooms"}', 'REVENUE', 'CREDIT', now())`,
      [cash, revenue, propertyId],
    );
    await c.query(
      `INSERT INTO fiscal_periods (id, property_id, year, month, status, updated_at) VALUES ($1, $2, 2026, 11, 'OPEN', now())`,
      [newId(), propertyId],
    );
    return { propertyId, userId: newId(), cash, revenue };
  }

  async function insertEntry(c: pg.PoolClient, f: Fixture, lines: [string, string, string][]): Promise<string> {
    const entryId = newId();
    await c.query(
      `INSERT INTO journal_entries (id, property_id, number, business_date, source_module, description, created_by)
       VALUES ($1, $2, $3, '2026-11-20', 'MANUAL', 'test', $4)`,
      [entryId, f.propertyId, `JV-${entryId.slice(-6)}`, f.userId],
    );
    for (const [index, [accountId, debit, credit]] of lines.entries()) {
      await c.query(
        `INSERT INTO journal_lines (id, entry_id, line_no, account_id, debit, credit) VALUES ($1, $2, $3, $4, $5, $6)`,
        [newId(), entryId, index + 1, accountId, debit, credit],
      );
    }
    return entryId;
  }

  /** Paksa constraint trigger deferred dicek sekarang (bukan menunggu COMMIT). */
  const checkDeferred = (c: pg.PoolClient) => c.query('SET CONSTRAINTS ALL IMMEDIATE');

  it('menerima jurnal seimbang', async () => {
    await inTx(async (c, f) => {
      await insertEntry(c, f, [
        [f.cash, '605000.00', '0'],
        [f.revenue, '0', '605000.00'],
      ]);
      await expect(checkDeferred(c)).resolves.toBeDefined();
    });
  });

  it('menolak jurnal tidak seimbang saat commit', async () => {
    await inTx(async (c, f) => {
      await insertEntry(c, f, [
        [f.cash, '605000.00', '0'],
        [f.revenue, '0', '600000.00'],
      ]);
      await expect(checkDeferred(c)).rejects.toThrow(/tidak seimbang/);
    });
  });

  it('menolak jurnal dengan kurang dari 2 baris', async () => {
    await inTx(async (c, f) => {
      await insertEntry(c, f, [[f.cash, '1000.00', '0']]);
      await expect(checkDeferred(c)).rejects.toThrow(/minimal 2 baris/);
    });
  });

  it('menolak baris jurnal dengan debit dan kredit sekaligus, atau nilai negatif', async () => {
    await inTx(async (c, f) => {
      await expect(insertEntry(c, f, [[f.cash, '1000.00', '1000.00']])).rejects.toThrow(/journal_lines_amount_check/);
    });
    await inTx(async (c, f) => {
      await expect(insertEntry(c, f, [[f.cash, '-1000.00', '0']])).rejects.toThrow(/journal_lines_amount_check/);
    });
  });

  it('baris jurnal tidak bisa diubah atau dihapus', async () => {
    await inTx(async (c, f) => {
      const entryId = await insertEntry(c, f, [
        [f.cash, '1000.00', '0'],
        [f.revenue, '0', '1000.00'],
      ]);
      await checkDeferred(c);
      await c.query('SAVEPOINT s');
      await expect(c.query(`UPDATE journal_lines SET debit = 2000 WHERE entry_id = $1 AND line_no = 1`, [entryId])).rejects.toThrow(/append-only/);
      await c.query('ROLLBACK TO SAVEPOINT s');
      await expect(c.query(`DELETE FROM journal_lines WHERE entry_id = $1`, [entryId])).rejects.toThrow(/append-only/);
    });
  });

  it('jurnal tidak bisa dihapus; hanya status POSTED → REVERSED yang boleh berubah', async () => {
    await inTx(async (c, f) => {
      const entryId = await insertEntry(c, f, [
        [f.cash, '1000.00', '0'],
        [f.revenue, '0', '1000.00'],
      ]);
      await checkDeferred(c);

      await c.query('SAVEPOINT s');
      await expect(c.query(`DELETE FROM journal_entries WHERE id = $1`, [entryId])).rejects.toThrow(/tidak boleh dihapus/);
      await c.query('ROLLBACK TO SAVEPOINT s');
      await expect(c.query(`UPDATE journal_entries SET description = 'ubah' WHERE id = $1`, [entryId])).rejects.toThrow(/tidak boleh diubah/);
      await c.query('ROLLBACK TO SAVEPOINT s');

      await c.query(`UPDATE journal_entries SET status = 'REVERSED' WHERE id = $1`, [entryId]);
      const { rows } = await c.query(`SELECT status FROM journal_entries WHERE id = $1`, [entryId]);
      expect(rows[0].status).toBe('REVERSED');

      await expect(c.query(`UPDATE journal_entries SET status = 'POSTED' WHERE id = $1`, [entryId])).rejects.toThrow(/tidak boleh diubah/);
    });
  });

  it('audit log tidak bisa diubah, dihapus, atau di-truncate', async () => {
    await inTx(async (c) => {
      const id = newId();
      await c.query(`INSERT INTO audit_logs (id, category, action) VALUES ($1, 'SYSTEM', 'test')`, [id]);
      await c.query('SAVEPOINT s');
      await expect(c.query(`UPDATE audit_logs SET action = 'ubah' WHERE id = $1`, [id])).rejects.toThrow(/append-only/);
      await c.query('ROLLBACK TO SAVEPOINT s');
      await expect(c.query(`DELETE FROM audit_logs WHERE id = $1`, [id])).rejects.toThrow(/append-only/);
      await c.query('ROLLBACK TO SAVEPOINT s');
      await expect(c.query(`TRUNCATE audit_logs`)).rejects.toThrow(/append-only/);
    });
  });

  it('jurnal ditolak bila periode fiskal belum dibuat atau sudah ditutup', async () => {
    await inTx(async (c, f) => {
      await c.query(`UPDATE fiscal_periods SET status = 'CLOSED' WHERE property_id = $1`, [f.propertyId]);
      await expect(insertEntry(c, f, [[f.cash, '1000.00', '0']])).rejects.toThrow(/tidak terbuka \(CLOSED\)/);
    });
    await inTx(async (c, f) => {
      await c.query(
        `INSERT INTO journal_entries (id, property_id, number, business_date, source_module, description, created_by)
         VALUES ($1, $2, 'JV-X', '2026-12-01', 'MANUAL', 'test', $3)`,
        [newId(), f.propertyId, f.userId],
      ).then(
        () => expect.fail('seharusnya ditolak'),
        (e: Error) => expect(e.message).toMatch(/belum dibuat/),
      );
    });
  });

  it('baris jurnal hanya untuk akun postable milik hotel yang sama', async () => {
    await inTx(async (c, f) => {
      const other = await createFixture(c);
      await expect(
        insertEntry(c, f, [
          [other.cash, '1000.00', '0'],
          [f.revenue, '0', '1000.00'],
        ]),
      ).rejects.toThrow(/tidak bisa diposting/);
    });
    await inTx(async (c, f) => {
      await c.query(`UPDATE accounts SET is_postable = false WHERE id = $1`, [f.cash]);
      await expect(insertEntry(c, f, [[f.cash, '1000.00', '0']])).rejects.toThrow(/tidak bisa diposting/);
    });
  });

  it('periode fiskal LOCKED tidak bisa diubah; periode tidak bisa dihapus', async () => {
    await inTx(async (c, f) => {
      await c.query('SAVEPOINT s');
      await expect(c.query(`DELETE FROM fiscal_periods WHERE property_id = $1`, [f.propertyId])).rejects.toThrow(/tidak boleh dihapus/);
      await c.query('ROLLBACK TO SAVEPOINT s');
      await c.query(`UPDATE fiscal_periods SET status = 'LOCKED' WHERE property_id = $1`, [f.propertyId]);
      await expect(c.query(`UPDATE fiscal_periods SET status = 'OPEN' WHERE property_id = $1`, [f.propertyId])).rejects.toThrow(/dikunci permanen/);
    });
  });

  it('tarif pajak harus 0–100%', async () => {
    await inTx(async (c, f) => {
      const taxTypeId = newId();
      await c.query(
        `INSERT INTO tax_types (id, property_id, code, name, sequence, updated_at) VALUES ($1, $2, 'PBJT', '{}', 2, now())`,
        [taxTypeId, f.propertyId],
      );
      await expect(
        c.query(`INSERT INTO tax_rates (id, tax_type_id, rate, base, effective_from) VALUES ($1, $2, 1.5, 'NET', '2026-01-01')`, [newId(), taxTypeId]),
      ).rejects.toThrow(/tax_rates_rate_check/);
    });
  });
});
