# Desain Teknis Fase 0 — Fondasi

Status: **draft untuk direview** · 20 Nov 2026

Fase 0 membangun fondasi yang dipakai semua modul berikutnya: struktur kode, data inti, keamanan, audit, akuntansi dasar (COA + posting engine), lisensi, realtime, dan bahasa. Tidak ada fitur operasional hotel di fase ini; hasil akhirnya adalah server lokal yang bisa login, mengelola master data hotel demo, dan membuat jurnal seimbang lewat posting engine.

## 1. Cakupan

| Kode (Katalog Fitur) | Fitur | Hasil di Fase 0 |
| --- | --- | --- |
| SYS-01 | User dan role dinamis | Login, user, role, izin per fitur + aksi |
| SYS-02 | Approval engine | Tabel dan service batas nilai per role (dipakai mulai Fase 1) |
| SYS-03, SYS-17 | Audit log dan activity log | Append-only, tidak bisa diubah/dihapus di level database |
| SYS-04 | Notifikasi real-time | Socket.IO dengan room per properti, departemen, user |
| SYS-05 | Bahasa | Kunci pesan backend id/en, field master multi-bahasa |
| SYS-06 | Offline-first | Outbox sinkron ke Cloud Hub (tabel + worker kosong) |
| SYS-07 | Backup | Skrip `pg_dump` terjadwal ke disk kedua |
| SYS-08, SYS-15 | Lisensi dan Super Admin | Verifikasi file lisensi di server; CLI penerbit lisensi (UI Super Admin menyusul) |
| SYS-10 | Keamanan | argon2id, JWT + refresh rotation, rate limit, helmet |
| SYS-12 | Master data properti | Properti, gedung, lantai, room type, kamar, departemen |
| SYS-18 | Konfigurasi sistem | Setting per properti dengan riwayat perubahan, penomoran dokumen |
| ACC-01, ACC-20 | COA USALI + cost center | Template COA, departemen USALI, cost center |
| ACC-02 | Posting engine | Kode transaksi → aturan posting → jurnal seimbang |
| ACC-24 | Mesin pajak | Tarif bertanggal, inklusif/eksklusif, urutan service-pajak |
| — | Business date | Tanggal operasional per properti, terpisah dari jam sistem |
| — | Kerangka `hms_web` | Login, pilih properti, i18n, tema dinamis per hotel, koneksi Socket.IO (aplikasi mobile `hms_app` menyusul) |

Di luar cakupan Fase 0: reservasi, folio, housekeeping, night audit (Fase 1), UI Super Admin dan Cloud Hub penuh (bertahap mulai Fase 1).

## 2. Struktur monorepo

```
kovalen_hms/
├── .github/workflows/          # api.yml, app.yml, release.yml (path filter)
├── docker/
│   ├── compose.dev.yml         # postgres, redis, api (dev)
│   └── compose.prod.yml        # dipakai di server hotel
├── docs/
├── hms_api/                    # Express + TypeScript + Prisma
├── hms_web/                    # Vite + React + Tailwind (FO, kasir, back office)
├── hms_app/                    # Flutter Android (HK, engineering, POS, GM) — menyusul
├── hms_agent/                  # Kovalen Agent (Fase 1)
├── hms_cloud/                  # Cloud Hub + CLI lisensi
├── hms_booking/                # booking engine (Fase 3)
└── packages/
    └── api_contract/           # OpenAPI → tipe TS (web) dan client Dart (mobile)
```

### 2.1 Struktur `hms_api` (per fitur, seperti rms_api)

```
hms_api/
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed/                   # hotel demo, COA USALI, role default
├── src/
│   ├── app.ts                  # buat Express app (dipakai test)
│   ├── server.ts               # http + Socket.IO + worker
│   ├── core/
│   │   ├── config/             # env tervalidasi Zod
│   │   ├── db/                 # Prisma client + extension (uuid v7, audit)
│   │   ├── errors/             # AppError, kode error, handler
│   │   ├── auth/               # JWT, middleware requireAuth, requirePermission
│   │   ├── i18n/               # katalog pesan id.json, en.json
│   │   ├── audit/              # auditLog.record()
│   │   ├── realtime/           # Socket.IO, emit ke room
│   │   ├── license/            # verifikasi file lisensi, guard fitur
│   │   ├── business-date/      # getBusinessDate(propertyId)
│   │   └── sync/               # outbox writer
│   ├── modules/
│   │   ├── auth/
│   │   │   ├── auth.routes.ts
│   │   │   ├── auth.controller.ts
│   │   │   ├── auth.service.ts
│   │   │   ├── auth.repository.ts
│   │   │   ├── auth.schema.ts      # Zod request/response
│   │   │   └── auth.test.ts
│   │   ├── users/  roles/  properties/  rooms/  room-types/
│   │   ├── departments/  settings/  sequences/
│   │   ├── accounting/         # accounts, cost-centers, periods, journals
│   │   ├── posting/            # transaction-codes, posting-rules, engine
│   │   └── tax/
│   └── routes.ts               # mount /api/v1/*
├── test/                       # helper DB test, factory
├── Dockerfile
└── package.json
```

Aturan lapisan: **route → controller → service → repository**. Controller hanya validasi (Zod) dan format respons; logika bisnis di service; akses Prisma hanya di repository. Service lain memanggil service, bukan repository modul lain.

## 3. Konvensi data

| Hal | Aturan |
| --- | --- |
| Primary key | UUID v7 (urut waktu, unik global), dibuat di aplikasi lewat Prisma client extension, kolom `@db.Uuid` |
| Nama tabel/kolom | `snake_case` di database (`@@map`/`@map`), `camelCase` di TypeScript dan JSON |
| Uang | `Decimal(18,2)`; kurs dan persen `Decimal(18,6)`; di TS pakai `Prisma.Decimal`, tidak pernah `number` |
| Waktu | `timestamptz` disimpan UTC; tampilan memakai `properties.timezone` |
| Tanggal operasional | `business_date` bertipe `date`, diambil dari `business_dates`, bukan dari jam server |
| Kolom standar | `id`, `created_at`, `created_by`, `updated_at`, `updated_by`, `version` (optimistic lock) |
| Properti | Setiap tabel transaksi dan master per hotel punya `property_id` |
| Hapus | Master data: `is_active = false`, tidak dihapus. Transaksi keuangan: append-only, koreksi lewat reversal |
| Multi-bahasa | Field teks master bertipe `jsonb`: `{"id": "Kamar Deluks", "en": "Deluxe Room"}` |
| Sinkron | Perubahan data yang perlu ke Cloud Hub ditulis ke `sync_outbox` dalam transaksi yang sama |

## 4. Model data inti

### 4.1 Diagram relasi (ringkas)

```
Property 1─* Building 1─* Floor 1─* Room *─1 RoomType
Property 1─1 BusinessDate
Property 1─* Department 1─* CostCenter
User *─* Property  (UserPropertyRole: user + property + role)
Role 1─* RolePermission (feature + action)   Role 1─* ApprovalLimit
Account (COA, hierarki parent)  ─ Department (opsional)
TransactionCode 1─* PostingRule ─ Account
TaxType 1─* TaxRate (bertanggal)
JournalEntry 1─* JournalLine *─1 Account / Department / CostCenter
FiscalPeriod (per properti, bulan)
AuditLog, SettingValue/SettingHistory, DocumentSequence, Device, RefreshToken, SyncOutbox
```

### 4.2 Cuplikan `schema.prisma`

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Property {
  id               String   @id @db.Uuid
  code             String   @unique
  name             String
  legalName        String?  @map("legal_name")
  npwp             String?
  address          String?
  timezone         String   @default("Asia/Jakarta")
  baseCurrency     String   @default("IDR") @map("base_currency") @db.Char(3)
  defaultLanguage  String   @default("id") @map("default_language")
  checkInTime      String   @default("14:00") @map("check_in_time")
  checkOutTime     String   @default("12:00") @map("check_out_time")
  isActive         Boolean  @default(true) @map("is_active")
  createdAt        DateTime @default(now()) @map("created_at") @db.Timestamptz
  updatedAt        DateTime @updatedAt @map("updated_at") @db.Timestamptz
  version          Int      @default(1)

  businessDate     BusinessDate?
  roomTypes        RoomType[]
  rooms            Room[]
  departments      Department[]

  @@map("properties")
}

model BusinessDate {
  propertyId        String    @id @map("property_id") @db.Uuid
  currentDate       DateTime  @map("current_date") @db.Date
  lastNightAuditAt  DateTime? @map("last_night_audit_at") @db.Timestamptz
  property          Property  @relation(fields: [propertyId], references: [id])

  @@map("business_dates")
}

model RoomType {
  id           String   @id @db.Uuid
  propertyId   String   @map("property_id") @db.Uuid
  code         String
  name         Json     // {"id": "...", "en": "..."}
  maxAdults    Int      @map("max_adults")
  maxChildren  Int      @default(0) @map("max_children")
  sortOrder    Int      @default(0) @map("sort_order")
  isActive     Boolean  @default(true) @map("is_active")
  property     Property @relation(fields: [propertyId], references: [id])
  rooms        Room[]

  @@unique([propertyId, code])
  @@map("room_types")
}

model Room {
  id           String   @id @db.Uuid
  propertyId   String   @map("property_id") @db.Uuid
  roomTypeId   String   @map("room_type_id") @db.Uuid
  floorId      String?  @map("floor_id") @db.Uuid
  number       String
  hkStatus     HkStatus @default(VACANT_DIRTY) @map("hk_status")
  isActive     Boolean  @default(true) @map("is_active")
  version      Int      @default(1)
  property     Property @relation(fields: [propertyId], references: [id])
  roomType     RoomType @relation(fields: [roomTypeId], references: [id])

  @@unique([propertyId, number])
  @@map("rooms")
}

enum HkStatus {
  VACANT_CLEAN
  VACANT_DIRTY
  OCCUPIED_CLEAN
  OCCUPIED_DIRTY
  INSPECTED
  OUT_OF_ORDER
  OUT_OF_SERVICE
}

model Role {
  id           String           @id @db.Uuid
  code         String           @unique
  name         Json
  level        Int              // makin kecil makin tinggi; Owner = 1
  isSystem     Boolean          @default(false) @map("is_system")
  permissions  RolePermission[]

  @@map("roles")
}

model RolePermission {
  roleId   String @map("role_id") @db.Uuid
  feature  String // misal "reservation", "folio.void"
  action   String // create | read | update | delete | approve
  role     Role   @relation(fields: [roleId], references: [id])

  @@id([roleId, feature, action])
  @@map("role_permissions")
}

model AuditLog {
  id          String   @id @db.Uuid
  propertyId  String?  @map("property_id") @db.Uuid
  userId      String?  @map("user_id") @db.Uuid
  deviceId    String?  @map("device_id") @db.Uuid
  category    String   // AUTH | DATA | APPROVAL | SYSTEM
  action      String   // misal "room.update", "auth.login_failed"
  entity      String?
  entityId    String?  @map("entity_id")
  before      Json?
  after       Json?
  reason      String?
  ip          String?
  createdAt   DateTime @default(now()) @map("created_at") @db.Timestamptz

  @@index([propertyId, createdAt])
  @@index([entity, entityId])
  @@map("audit_logs")
}

model Account {
  id             String        @id @db.Uuid
  propertyId     String        @map("property_id") @db.Uuid
  code           String
  name           Json
  type           AccountType
  normalBalance  NormalBalance @map("normal_balance")
  usaliSection   String?       @map("usali_section") // ROOMS, FNB, OOD, UNDISTRIBUTED, FIXED_CHARGES
  parentId       String?       @map("parent_id") @db.Uuid
  isPostable     Boolean       @default(true) @map("is_postable")
  isActive       Boolean       @default(true) @map("is_active")

  @@unique([propertyId, code])
  @@map("accounts")
}

enum AccountType {
  ASSET
  LIABILITY
  EQUITY
  REVENUE
  CONTRA_REVENUE   // allowance, sesuai USALI
  COST_OF_SALES
  EXPENSE
}

enum NormalBalance {
  DEBIT
  CREDIT
}

model JournalEntry {
  id            String        @id @db.Uuid
  propertyId    String        @map("property_id") @db.Uuid
  number        String        // dari DocumentSequence, misal JV-2611-00001
  businessDate  DateTime      @map("business_date") @db.Date
  sourceModule  String        @map("source_module") // MANUAL, FOLIO, POS, AP, ...
  sourceId      String?       @map("source_id")
  description   String
  status        JournalStatus @default(POSTED)
  reversalOfId  String?       @unique @map("reversal_of_id") @db.Uuid
  createdAt     DateTime      @default(now()) @map("created_at") @db.Timestamptz
  createdBy     String        @map("created_by") @db.Uuid
  lines         JournalLine[]

  @@unique([propertyId, number])
  @@index([propertyId, businessDate])
  @@map("journal_entries")
}

enum JournalStatus {
  POSTED
  REVERSED
}

model JournalLine {
  id            String       @id @db.Uuid
  entryId       String       @map("entry_id") @db.Uuid
  accountId     String       @map("account_id") @db.Uuid
  departmentId  String?      @map("department_id") @db.Uuid
  costCenterId  String?      @map("cost_center_id") @db.Uuid
  debit         Decimal      @default(0) @db.Decimal(18, 2)
  credit        Decimal      @default(0) @db.Decimal(18, 2)
  currency      String       @default("IDR") @db.Char(3)
  fxRate        Decimal      @default(1) @map("fx_rate") @db.Decimal(18, 6)
  memo          String?
  entry         JournalEntry @relation(fields: [entryId], references: [id])

  @@index([accountId])
  @@map("journal_lines")
}
```

Model lain (Building, Floor, Department, CostCenter, User, UserPropertyRole, ApprovalLimit, Device, RefreshToken, SettingValue, SettingHistory, DocumentSequence, FiscalPeriod, TransactionCode, PostingRule, TaxType, TaxRate, SyncOutbox) mengikuti konvensi yang sama dan ditulis langsung di `schema.prisma` saat implementasi.

### 4.3 Pengaman di level database (migrasi SQL manual)

- `audit_logs` dan `journal_lines`: trigger yang menolak `UPDATE` dan `DELETE`.
- `journal_entries`: hanya kolom `status` yang boleh berubah (POSTED → REVERSED).
- Constraint trigger *deferred* yang memastikan total debit = total kredit per `entry_id` saat commit.
- `CHECK (debit >= 0 AND credit >= 0 AND (debit = 0 OR credit = 0))` di `journal_lines`.

## 5. Posting engine

Semua modul membuat jurnal dengan mengirim **kejadian bisnis** ke posting engine, tidak pernah menulis `journal_entries` langsung.

```ts
// contoh pemakaian dari modul folio (Fase 1)
await postingEngine.post(tx, {
  propertyId,
  businessDate,
  sourceModule: 'FOLIO',
  sourceId: folioLine.id,
  description: `Room charge ${room.number}`,
  items: [
    { transactionCode: 'RM',   amount: new Prisma.Decimal('500000') },
    // pajak dan service dihitung mesin pajak dari kode RM
  ],
});
```

Alur di dalam engine:

1. Ambil `TransactionCode` (misal `RM` = Room Revenue) dan aturan pajaknya.
2. Mesin pajak menghitung service charge dan PBJT sesuai tarif yang berlaku pada `businessDate`.
3. `PostingRule` memetakan tiap komponen ke akun debit/kredit + departemen.
4. Validasi: jurnal seimbang, periode fiskal terbuka, akun postable dan aktif.
5. Tulis `journal_entries` + `journal_lines` dalam transaksi database yang sama dengan transaksi sumber, lalu catat audit.

Kalau satu langkah gagal, transaksi sumber ikut batal: tidak mungkin ada folio tanpa jurnal atau jurnal tanpa folio.

## 6. Mesin pajak

| Field `TaxRate` | Contoh |
| --- | --- |
| `taxTypeCode` | `SERVICE`, `PBJT`, `PPN` |
| `rate` | `0.100000` |
| `base` | `NET` atau `NET_PLUS_PREVIOUS` (PBJT dihitung dari harga + service) |
| `sequence` | Urutan hitung: service (1) lalu PBJT (2) |
| `inclusive` | Harga sudah termasuk pajak atau belum |
| `rounding` | `HALF_UP` ke 0 desimal (rupiah) |
| `effectiveFrom` / `effectiveTo` | Tarif berlaku per tanggal; perubahan tarif tidak mengubah transaksi lama |

Contoh harga kamar Rp 500.000 eksklusif, service 10%, PBJT 10% dari harga + service: service Rp 50.000, PBJT Rp 55.000, total Rp 605.000. Tarif dan urutan ini dikonfigurasi per properti, bukan dikodekan.

## 7. Konvensi API

| Hal | Aturan |
| --- | --- |
| Base path | `/api/v1` |
| Format | JSON `camelCase`; uang dikirim sebagai **string** (`"500000.00"`) agar tidak kehilangan presisi |
| Bahasa | Header `Accept-Language: id` atau `en`; pesan error diterjemahkan dari kode |
| Properti aktif | Header `X-Property-Id`; server memastikan user punya akses ke properti tersebut |
| Error | `{ "error": { "code": "ROOM_NUMBER_TAKEN", "message": "Nomor kamar sudah dipakai", "details": {...} } }` |
| Validasi | Zod di setiap request; error `VALIDATION_FAILED` dengan daftar field |
| Pagination | Cursor (`?cursor=...&limit=50`) |
| Idempotensi | Header `Idempotency-Key` wajib untuk transaksi uang (Fase 1+), disimpan 24 jam |
| Optimistic lock | Update mengirim `version`; versi beda → `409 VERSION_CONFLICT` |
| Dokumentasi | OpenAPI 3.1 digenerate dari skema Zod (`zod-openapi`); docs interaktif Scalar di `/api/docs` dan Swagger UI di `/api/docs/swagger` (aset lokal, jalan tanpa internet); ekspor ke `packages/api_contract` |

## 8. Autentikasi dan otorisasi

- Password di-hash **argon2id**; user baru wajib ganti password saat login pertama.
- Access token JWT 15 menit; refresh token acak 30 hari, disimpan sebagai hash, **dirotasi** setiap dipakai (token lama yang dipakai ulang → semua sesi user itu dicabut).
- Setiap perangkat terdaftar (`devices`); token terikat ke perangkat.
- Middleware `requirePermission('room', 'update')` mengecek izin role user di properti aktif.
- Login gagal dibatasi (rate limit per username + IP) dan dicatat di audit log.

## 9. Realtime (Socket.IO)

| Room | Penerima |
| --- | --- |
| `property:{id}` | Semua perangkat di hotel itu |
| `dept:{propertyId}:{code}` | Misal semua perangkat housekeeping |
| `user:{id}` | Notifikasi pribadi (approval, pesan) |

Nama event: `domain.entity.verb`, misal `room.status.changed`, `approval.requested`. Koneksi diautentikasi dengan access token yang sama.

## 10. Lisensi

File lisensi `license.kvl` = `base64url(payload JSON)` + `.` + `base64url(tanda tangan Ed25519)`.

```json
{
  "licenseId": "0193a1b2-...",
  "customer": "PT Hotel Contoh",
  "propertyCodes": ["HDK01"],
  "type": "subscription",
  "rooms": 40,
  "modules": ["pms", "accounting", "pos", "hr"],
  "maxDevices": 15,
  "issuedAt": "2026-12-01T00:00:00Z",
  "validUntil": "2027-12-01T00:00:00Z",
  "maintenanceUntil": null,
  "graceDays": 14,
  "serverFingerprint": "sha256:..."
}
```

- Server memverifikasi dengan kunci publik yang ditanam di build (`crypto.verify` Node.js mendukung Ed25519).
- `hms_cloud/cli` berisi perintah `license issue`; kunci privat **tidak pernah** masuk repo.
- Server menyimpan `last_seen_at` paling akhir; jika jam sistem lebih mundur dari nilai itu, server menganggap lisensi dalam masa tenggang dan mencatat peringatan.
- Guard `requireModule('pos')` menolak endpoint modul yang tidak dibeli; status Terbatas memblokir endpoint pembuatan reservasi/check-in saja.

## 11. Bahasa (i18n)

- Backend: kode error dan pesan di `src/core/i18n/id.json` dan `en.json`; bahasa dari `Accept-Language`, fallback ke `properties.default_language`.
- Master data: field `jsonb` `{id, en}`; API mengembalikan objek lengkap, aplikasi memilih bahasa tampilan.
- Web: i18next dengan `src/i18n/id.ts` dan `en.ts`.
- Mobile (Flutter): `gen-l10n` dengan `lib/l10n/app_id.arb` dan `app_en.arb`.
- Pilihan bahasa per user disimpan di profil.
- Bahasa baru = tambah file terjemahan + kunci `xx` di field master, tanpa perubahan kode.

## 12. Lingkungan pengembangan

`docker/compose.dev.yml` menjalankan:

| Service | Image | Port lokal |
| --- | --- | --- |
| `db` | `postgres:16` | 5432 |
| `redis` | `redis:7` | 6379 |
| `api` | build dari `hms_api` (hot reload `tsx watch`) | 3000 |

Perintah harian:

```bash
docker compose -f docker/compose.dev.yml up -d db redis
cd hms_api
npm run dev             # API di http://localhost:3000
npm run db:migrate      # prisma migrate dev
npm run db:seed         # hotel demo + COA + role default
npm test                # Vitest + Supertest, database test terpisah
```

Produksi di server hotel memakai `compose.prod.yml` dengan Caddy sebagai reverse proxy HTTPS (sertifikat dari CA internal Kovalen, dipercaya oleh browser dan aplikasi Android).

## 13. Data hotel demo (seed)

| Item | Isi |
| --- | --- |
| Properti | Hotel Demo Kovalen (`HDK01`), Bandung, zona waktu Asia/Jakarta |
| Gedung/lantai | 1 gedung, lantai 1–4 |
| Room type | STD Standard (20), SUP Superior (12), DLX Deluxe (6), STE Suite (2) — total 40 kamar |
| Departemen USALI | Rooms, F&B, Other Operated, Administrative & General, Sales & Marketing, Property Operation & Maintenance, Utilities, Information & Telecommunication, Fixed Charges |
| COA | Template USALI ringkas: 1xxx aset, 2xxx liabilitas, 3xxx ekuitas, 4xxx pendapatan per departemen, 5xxx HPP, 6xxx biaya gaji, 7xxx biaya departemen lain, 8xxx undistributed, 9xxx fixed charges |
| Pajak | Service 10% (urutan 1), PBJT 10% dari harga + service (urutan 2) |
| Role default | Owner, GM, FO Manager, Receptionist, Night Auditor, Executive Housekeeper, Room Attendant, Engineer, F&B Manager, Cashier Outlet, Purchasing, Storekeeper, Accountant, Income Auditor, HR |
| User | `owner` (wajib ganti password saat login pertama) |

COA dan aturan posting ini adalah draf teknis; perlu direview akuntan hotel sebelum Fase 2.

## 14. Urutan pengerjaan dan kriteria selesai

| # | Pekerjaan | Selesai jika |
| --- | --- | --- |
| 0.1 | Kerangka `hms_api`, Docker dev, health check, CI `api.yml` | `GET /api/v1/health` 200, CI hijau |
| 0.2 | Prisma schema inti + migrasi + trigger pengaman + seed hotel demo | `db:seed` membuat 40 kamar, COA, role |
| 0.3 | Auth (argon2id, JWT, refresh rotation, device), first-login ganti password | Test login, refresh, reuse-detection lulus |
| 0.4 | Role dinamis + `requirePermission` + approval limit | Test akses per role lulus |
| 0.5 | Audit log + activity log | Update/delete di `audit_logs` ditolak database |
| 0.6 | Master data: properti, gedung, lantai, room type, kamar, departemen, cost center | CRUD + audit + optimistic lock |
| 0.7 | Setting, penomoran dokumen, business date | Nomor dokumen tidak pernah dobel (test paralel) |
| 0.8 | Akuntansi dasar: akun, periode fiskal, jurnal manual + reversal | Jurnal tidak seimbang ditolak database |
| 0.9 | Mesin pajak + kode transaksi + posting engine | Contoh Rp 500.000 → jurnal Rp 605.000 seimbang |
| 0.10 | Lisensi: verifikasi file, guard modul, CLI `license issue` | File diubah 1 karakter → ditolak |
| 0.11 | Socket.IO + outbox sinkron (tanpa pengirim) | Event `room.status.changed` diterima klien test |
| 0.12 | Kerangka `hms_web`: login, pilih properti, i18n id/en, tema, socket, room rack, master kamar | Login dari browser ke API lokal, perubahan kamar tampil realtime |

## 15. Pertanyaan untuk direview

1. Daftar role default di bagian 13 sudah sesuai, atau ada yang perlu ditambah/dihapus?
2. Format nomor dokumen, misal `JV-2611-00001` (jenis-tahun-bulan-urut, reset bulanan): setuju?
3. Hotel demo 40 kamar dengan 4 room type: cukup untuk pengujian, atau ingin lebih besar?
4. Palet warna dan tipografi aplikasi: pakai identitas Kovalen (maroon #7D0B1E + hitam #171717) atau palet tersendiri untuk HMS?
