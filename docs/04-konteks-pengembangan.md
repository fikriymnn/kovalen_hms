# Konteks pengembangan Kovalen HMS

Ringkasan untuk memulai sesi kerja baru tanpa membaca ulang seluruh kode. Perbarui bagian **Status** setiap kali satu langkah selesai.

## Produk

- Sistem manajemen hotel standar internasional, dari front office sampai back office accounting (USALI).
- Dijual per hotel, **on-premise** (bukan SaaS), harus tetap jalan **offline**. Satu server bisa melayani beberapa hotel dalam satu organisasi.
- Dokumen acuan: `01-rencana-proyek.md` (fase), `02-katalog-fitur.md` (fitur), `03-desain-fase-0.md` (arsitektur dasar).

## Aturan kerja

- Bahasa komunikasi: Indonesia; jawaban singkat dan langsung.
- Repo: `C:\Porto\kovalen_hms`, monorepo `github.com/fikriymnn/kovalen_hms`, branch `main`. Git dijalankan pemilik sendiri.
- Tidak ada nama asisten AI (merek alat bantu) di nama folder, nama file, atau isi file mana pun di repo.
- File `.github/**` dikirim sebagai lampiran, tidak ditulis langsung.
- Uji API memakai Scalar (`http://localhost:3000/api/docs`), bukan Postman.
- **Tanpa reset database:** setiap data awal baru (kode transaksi, izin, setting, batas approval) wajib masuk migrasi, bukan hanya seed. Cukup `npm run db:migrate`.
- Hemat token:
  - satu langkah per percakapan;
  - tidak ada screenshot kecuali diminta;
  - jalankan test yang terkait saja;
  - `openapi.json` dan `schema.d.ts` di-generate pemilik sendiri.

## Stack

| Bagian | Teknologi |
|---|---|
| API (`hms_api`) | Node 22, Express 5, TypeScript, Prisma 7.10 (adapter-pg), PostgreSQL 16, Redis, BullMQ, Socket.IO, Zod + zod-openapi, Vitest |
| Web (`hms_web`) | Vite, React 19, Tailwind 4, TanStack Router (code-based) + Query, openapi-fetch (tipe dari `packages/api_contract/openapi.json`), i18next id/en, socket.io-client |
| Mobile (rencana) | Flutter, hanya untuk housekeeping, engineering, POS tablet, dashboard GM; FCM saat background |
| Dev | `docker/compose.dev.yml`: db, redis, api (hot reload), web (5173) |

**Bukan Next.js.** Realtime web memakai Socket.IO.

## Pola backend (wajib diikuti)

- **Modul:** `src/modules/<nama>/`
  - Biasanya ada `*.schema.ts` (Zod + `.meta({ id })`), service class, fungsi `xxxRoutes(db, tokens, access)`, dan `xxxPaths` (OpenAPI).
  - Router dipasang di `src/routes.ts`; paths didaftarkan di `src/core/openapi/document.ts`.
- **CRUD master data:** `src/core/crud/crud.ts` (`CrudResource`, `CrudService`, `crudRoutes`, `crudPaths`).
  - Data selalu dibatasi ke hotel aktif (`X-Property-Id`).
  - Optimistic lock lewat `version`.
  - Tidak ada hapus; dinonaktifkan dengan `isActive`.
  - Setiap perubahan dicatat di audit log.
- **Izin:**
  - Daftar fitur: `FEATURES` di `src/core/auth/permissions.ts`. Aksi: `create`, `read`, `update`, `delete`, `approve`.
  - Middleware `requirePermission(feature, action)`.
  - Batas nilai uang per role: tabel `approval_limits` (`folio.void`, `folio.refund`, …). Tidak ada baris berarti tidak boleh.
- **Error:** `throw new AppError(status, 'KODE', undefined, details, params)`. Pesan id/en ada di `src/core/i18n/messages.ts`.
- **Uang:** string desimal (`moneySchema`), hitungan memakai `Decimal`, keluaran `fmt()`. Tanggal disimpan sebagai `YYYY-MM-DD` (`toDbDate`, `fromDbDate`, `addDays`).
- **Business date:** `getBusinessDate(db, propertyId)`. Hanya maju +1 hari lewat night audit (dijaga trigger).
- **Penomoran dokumen:** `nextDocumentNumber(tx, propertyId, 'RESERVATION' | 'DEPOSIT' | 'FOLIO' | 'INVOICE' | …)`. Gap-free, format bisa diatur per hotel.
- **Setting:** katalog di `src/core/settings/catalog.ts`, dibaca dengan `getSetting(db, propertyId, SETTINGS.x)`.
- **Akuntansi:**
  - `postTransaction(tx, { code, amount, date, … })`: pajak dihitung lewat transaction code + posting rule, jurnal double-entry dibuat otomatis.
  - Jurnal manual: `postJournal` / `reverseJournal`.
  - Jurnal hanya bisa masuk ke periode yang OPEN (dijaga trigger).
- **City ledger (AR):** pembayaran folio dengan kode `arTransfer` (CL) wajib `arAccountId` → invoice AR dibuat di transaksi yang sama (`assertTransferAllowed` + `createFolioInvoice`). Saldo akun dihitung saat dibaca (`accountBalances`); perubahan saldo satu akun dikunci `lockArAccount`. Kode transaksi grup `AR_PAYMENT` (pelunasan) dan `AR_ADJUSTMENT` (credit note).
- **Routing:** `routeFor(db, reservationRoomId, fromFolioId, code)` menentukan folio tujuan tagihan (route aktif pertama yang cocok, satu lompatan). Wajib dipakai setiap posting tagihan kamar (manual, room charge, night audit). Route dibuat otomatis saat check-in dari `reservations.billing` (folio perusahaan) atau `reservation_groups.billing` (master folio).
- **Rate kontrak:** rate plan `restricted` hanya lolos `priceLines` bila `companyId` punya kontrak (`company_rate_plans`) yang mencakup semua malam (`hasContract`).
- **Block grup:** `assertAvailability(tx, propertyId, lines, { overbookingLimit, businessDate, excludeReservationId })`; baris boleh membawa `groupId`. Sisa block (block − pick-up) menahan inventori sampai `cutOffDate` (`groupHolds`, `heldByNight`).
- **Realtime:** `queueEvent(res, { type: 'x.updated', propertyId, feature, payload })`. Event dikirim setelah respons 2xx. Di web, `queryKeysFor` di `RealtimeProvider.tsx` memetakan event ke query yang disegarkan.
- **Dalam satu transaksi Prisma** query harus berurutan: tanpa `Promise.all` dan tanpa nested include (pg@9 menolak query paralel).
- **Migrasi:** SQL ditulis manual dengan format persis Prisma. Pengaman (trigger, check, exclusion constraint) dan data awal ditaruh di migrasi `*_guards` terpisah.
- **Test integrasi:**
  - Database `_test` dibangun ulang dari file migrasi.
  - Tiap file test membuat organisasi, hotel dan user sendiri. Username harus unik antar file (misalnya prefix `fd_`, `rsv_`).
  - Helper: `buildTestApp({ prisma })`.

## Pola web

- Halaman ada di `src/pages/**`, route di `src/router.tsx`, menu di `src/layout/AppShell.tsx`.
- Query/mutasi memakai `api.GET/POST(...)` + `unwrap()`. Header hotel: `ph(property.id)`. Cek izin dengan `can(property, 'fitur:aksi')`.
- Komponen di `src/components/ui.tsx`: `Button`, `Field`, `Input`, `Select`, `Textarea`, `Dialog`, `Spinner`, `Banner`, `Kbd`.
- Desain:
  - IBM Plex, netral hangat, sudut 4px, tabel padat, angka `num` (tabular).
  - Aksen dan sidebar mengikuti tema hotel (7 template); warna status kamar/peringatan tetap.
  - Jangan terlihat "AI": tanpa ornamen yang tidak perlu, animasi halus, menghormati `prefers-reduced-motion`.
- Semua teks lewat i18n (`src/i18n/id.ts`, `en.ts`). Key i18next **tidak boleh mengandung titik**.

## Data demo (seed)

- Organisasi `KDG`; hotel `HDK01` (40 kamar) dan `HDK02` (10 kamar). User `owner`; password dari `SEED_OWNER_PASSWORD`.
- **Pajak:** SERVICE 10%, PBJT 10% dari harga + service, PPN 11%.
- **Kode transaksi:**
  - tagihan: RM, RMNS, FBF, FBB, MTG, LDY, TRP, RENT, ALWRM;
  - pembayaran: CASH, CARD, QRIS, TRF, CL (transfer ke city ledger);
  - deposit: DEP, DEPTRF, DEPCARD, DEPQRIS;
  - pemakaian deposit: DEPAPP;
  - pelunasan city ledger: ARCASH, ARTRF, ARCARD, ARQRIS; credit note: ARADJ.
- **Perusahaan demo (seed baru):** TLKM, BJBTOUR, PEMKOT + akun city ledger di kedua hotel.
- **Akun penting:** 1100 Kas FO, 1200 Guest Ledger, 1210 City Ledger, 2110 Deposit Tamu, 2200 PBJT, 2240 Service, 4100 Pendapatan Kamar.
- **Rate plan:** BAR, BB (+150 rb, termasuk sarapan), NRF (−10%, non-refundable), CORP (−15%, kontrak; seed baru, TLKM).

## Status

**Fase 0 selesai:** auth, role/izin, user, master data, setting, penomoran, business date, akuntansi (COA, periode, jurnal, neraca saldo), pajak & posting, lisensi offline, realtime, outbox sync, web dasar (login, pilih hotel, room rack, master kamar, tema).

**Fase 1:**

| Langkah | Isi | Status |
|---|---|---|
| 1.1 | Profil tamu, rate plan (harga dasar, kalender, kebijakan batal/deposit), ketersediaan, reservasi (quote, buat/ubah, konfirmasi, batal + denda, assign kamar, deposit + jurnal, riwayat) | Selesai (API + web) |
| 1.2 | Shift kasir, check-in/walk-in, folio (tagihan, pembayaran, void, pindah, refund), pindah kamar, ubah tanggal keluar, check-out, room charge manual, room rack dengan nama tamu | Selesai (API + web) |
| 1.3 | Profil perusahaan/TA, akun city ledger (limit, termin, hold), transfer CL → invoice AR, pembayaran + alokasi, credit note, statement, aging; grup (block, pick-up, cut-off, rooming list CSV/tempel, master folio, batal) | Selesai (API + web) |
| 1.3b | Routing instruction (manual + otomatis dari billing reservasi/grup), rate kontrak perusahaan (restricted), folio denda batal (non-tamu, deposit dipakai) | Selesai (API + web) |
| 1.4 | Night audit: room charge otomatis, no-show, tutup hari, laporan; check-in grup sekaligus | Berikutnya |

Catatan terbuka:
- No-show (1.4) memakai `penaltyFolio` yang sama (status NO_SHOW + `cancelPenalty`).
- Write-off piutang (`ar.write_off`) dan PDF invoice/statement belum ada (statement dicetak dari browser).
- Koreksi transaksi setelah night audit (adjustment/rebate `folio.rebate`) belum ada.
- Form reservasi: semua kamar satu tanggal (API sudah mendukung tanggal per kamar).
- Pindah kamar beda tipe belum mengecek ketersediaan tipe tujuan.
