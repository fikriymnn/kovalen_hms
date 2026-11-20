# hms_api

API server lokal Kovalen HMS: Express 5 + TypeScript + Prisma 7 + PostgreSQL 16 + Redis 7.

## Menjalankan untuk pengembangan

### Cara A — semua di Docker (disarankan)

API, PostgreSQL dan Redis jalan di Docker dengan hot reload: simpan file `.ts`, API restart otomatis.

```bash
# dari root repo
docker compose -f docker/compose.dev.yml up -d --build
docker compose -f docker/compose.dev.yml logs -f api      # lihat log API
```

Perintah database dijalankan di dalam container API:

```bash
docker compose -f docker/compose.dev.yml exec api npx prisma migrate dev
docker compose -f docker/compose.dev.yml exec api npm run db:seed
docker compose -f docker/compose.dev.yml exec api npm test
```

Setelah menambah paket npm baru, bangun ulang container (`-V` memperbarui node_modules container):

```bash
docker compose -f docker/compose.dev.yml up -d --build -V api
```

### Cara B — API di terminal Windows

```bash
docker compose -f docker/compose.dev.yml up -d db redis
cd hms_api
cp .env.example .env
npm install
npm run db:generate      # generate Prisma Client
npx prisma migrate dev   # buat/jalankan migrasi database
npm run db:seed          # hotel demo: 2 properti, 50 kamar, COA, role, user owner
npm run dev
```

Jangan jalankan Cara A dan Cara B bersamaan: keduanya memakai port 3000.

### Test

`npm test` menjalankan unit test dan, jika `DATABASE_URL` tersedia, test integrasi database. Test integrasi memakai **database terpisah** `kovalen_hms_test` yang dibuat ulang otomatis dari file migrasi setiap kali test jalan, jadi data pengembangan tidak tersentuh. Di Cara A, `DATABASE_URL` sudah diset di container; di Cara B dibaca dari `.env`.

### Autentikasi

| Endpoint | Fungsi |
| --- | --- |
| `POST /api/v1/auth/login` | Login → access token (15 menit) + refresh token (30 hari) + profil + properti yang bisa diakses |
| `POST /api/v1/auth/refresh` | Tukar refresh token dengan pasangan baru (rotasi) |
| `POST /api/v1/auth/logout` | Cabut sesi |
| `POST /api/v1/auth/change-password` | Ganti password; semua sesi lain dicabut |
| `GET /api/v1/auth/me` | Profil dan daftar properti |

Aturan keamanan:

- Password di-hash argon2id; minimal 10 karakter, ada huruf dan angka, tidak mengandung username
- 5 kali password salah → akun dikunci 15 menit; login dibatasi 20 request/menit per IP
- Refresh token disimpan sebagai hash SHA-256 dan dirotasi setiap dipakai; token lama dipakai ulang → seluruh sesi dicabut
- User dengan `mustChangePassword` hanya boleh memanggil `/auth/me`, `/auth/change-password`, `/auth/logout`
- Semua login, gagal login, penguncian akun, logout dan ganti password tercatat di audit log

Uji di Scalar: panggil `POST /auth/login`, salin `accessToken`, isi di bagian **Authentication → Bearer**.

### Pengaman database

Migrasi `db_guards` memasang aturan yang berlaku walaupun ada bug di kode atau query manual:

- `audit_logs` dan `journal_lines` append-only (UPDATE/DELETE/TRUNCATE ditolak)
- `journal_entries` tidak bisa dihapus; satu-satunya perubahan sah adalah status `POSTED → REVERSED`
- Jurnal wajib seimbang (debit = kredit) dan minimal 2 baris, dicek saat COMMIT
- Baris jurnal: tepat satu sisi (debit atau kredit) terisi, tidak negatif
- Tarif pajak 0–100%, bulan periode fiskal 1–12

Seed mencetak password awal user `owner` sekali saja (atau pakai `SEED_OWNER_PASSWORD` di `.env`). Password wajib diganti saat login pertama.

Cek:
- Health: http://localhost:3000/api/v1/health
- **Dokumentasi + uji API (Scalar): http://localhost:3000/api/docs**
- Swagger UI: http://localhost:3000/api/docs/swagger

## Script

| Perintah | Fungsi |
| --- | --- |
| `npm run dev` | Server dengan hot reload (`tsx watch`) |
| `npm run dev:docker` | Dipakai container dev: generate Prisma Client lalu hot reload dengan polling |
| `npm run build` / `npm start` | Build ke `dist/` lalu jalankan |
| `npm run typecheck` | Cek tipe TypeScript |
| `npm run lint` | ESLint |
| `npm test` | Vitest + Supertest |
| `npm run db:generate` | Generate Prisma Client ke `src/generated/prisma` |
| `npm run db:migrate` | Buat dan jalankan migrasi (pengembangan) |
| `npm run db:deploy` | Jalankan migrasi (produksi) |
| `npm run db:seed` | Isi data hotel demo (dilewati jika sudah ada) |
| `npm run db:reset` | Hapus semua data, jalankan ulang migrasi + seed (hanya development) |
| `npm run db:studio` | Prisma Studio: lihat/edit data di browser |
| `npm run user:reset-password -- <username> [password]` | Reset password user dari server (lupa password / akun terkunci) |
| `npm run openapi:export` | Tulis spesifikasi ke `packages/api_contract/openapi.json` |

## Endpoint

| Endpoint | Fungsi |
| --- | --- |
| `GET /api/v1/health/live` | Liveness: proses hidup |
| `GET /api/v1/health` | Readiness: cek database dan Redis; 200 `ok` atau 503 `degraded` |
| `GET /api/docs` | Dokumentasi interaktif Scalar (aset lokal, jalan tanpa internet) |
| `GET /api/docs/swagger` | Swagger UI |
| `GET /api/openapi.json` | Spesifikasi OpenAPI 3.1 |

Dokumentasi aktif otomatis di development dan mati di production, kecuali `API_DOCS_ENABLED=true`.

### Menambah endpoint ke dokumentasi

Skema request/response ditulis sekali dengan Zod (`<fitur>.schema.ts`) dan dipakai untuk validasi sekaligus dokumentasi. Daftarkan path di `<fitur>.openapi.ts`, lalu tambahkan ke `modulePaths` di `src/core/openapi/document.ts`.

## Struktur

```
src/
├── app.ts            # createApp(): middleware, route, error handler
├── server.ts         # HTTP server + graceful shutdown
├── routes.ts         # mount modul di /api/v1
├── core/             # config, errors, infra, logger, openapi
└── modules/<fitur>/  # <fitur>.routes / controller / service / repository / schema
```

Desain lengkap: [docs/03-desain-fase-0.md](../docs/03-desain-fase-0.md).
