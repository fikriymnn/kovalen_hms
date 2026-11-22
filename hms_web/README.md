# hms_web

Web app staf Kovalen HMS: front office, back office dan setup. Dibuka lewat browser dari server hotel (LAN), tetap jalan tanpa internet.

Stack: Vite, React 19, TypeScript, Tailwind CSS 4, TanStack Router + Query, klien API bertipe dari OpenAPI (`openapi-fetch`), i18next (id/en), Socket.IO.

## Menjalankan

Paling mudah lewat Docker (bersama db, redis, api), dari root repo:

```bash
docker compose -f docker/compose.dev.yml up -d
```

Buka http://localhost:5173. Login dengan user `owner` (password dari output seed).

Tanpa Docker (API sudah jalan di port 3000):

```bash
npm install
npm run dev
```

## Script

| Script | Isi |
| --- | --- |
| `npm run dev` | Dev server + hot reload; `/api` (REST dan realtime) diteruskan ke `VITE_API_TARGET` (default `http://localhost:3000`) |
| `npm run build` | Typecheck lalu build ke `dist/` |
| `npm run typecheck` / `lint` / `test` | Pemeriksaan |
| `npm run api:types` | Buat ulang `src/api/schema.d.ts` dari `packages/api_contract/openapi.json` |

Setelah endpoint API berubah: di `hms_api` jalankan `npm run openapi:export`, lalu di sini `npm run api:types`. TypeScript langsung menunjukkan kode yang perlu disesuaikan.

## Arsitektur singkat

- **Sesi**: access token hanya di memori; refresh token di cookie httpOnly (`X-Auth-Mode: cookie`). Access token diperbarui otomatis 60 detik sebelum habis; respons 401 memicu refresh sekali lalu permintaan diulang. Membuka ulang tab melanjutkan sesi dari cookie
- **Klien API** (`src/api/client.ts`): bertipe penuh dari OpenAPI, memasang `Authorization`, `X-Property-Id`, `Accept-Language`. Pesan error dari server sudah sesuai bahasa
- **Realtime** (`src/realtime`): Socket.IO `/api/realtime`, bergabung ke hotel aktif. Event menyegarkan data terkait (TanStack Query); setelah tersambung ulang semua data diambil ulang. `useRealtimeEvent` untuk efek khusus (kedip kamar, notifikasi)
- **Tema** (`src/theme/themes.ts`): 7 template dari setting hotel `appearance.theme`, dipasang lewat CSS variable tanpa reload. Hanya aksen dan sidebar yang berubah; warna status kamar, peringatan dan bahaya tetap. Test memastikan semua tema memenuhi kontras WCAG AA
- **Desain**: IBM Plex Sans/Mono dibundel lokal (tidak butuh internet), token di `src/styles.css`, sudut 4px, garis tipis, tabel rapat. Animasi menghormati *reduce motion*
- **Izin**: menu dan tombol mengikuti `permissions` hotel aktif dari profil login; server tetap memeriksa ulang

## Halaman

| Rute | Halaman |
| --- | --- |
| `/login` | Login |
| `/ganti-password` | Wajib ganti password (user baru / direset) |
| `/` | Pilih hotel (langsung terbuka bila hanya satu, atau hotel terakhir di perangkat ini) |
| `/h/:kode/rack` | Room rack: KPI, filter status, realtime |
| `/h/:kode/rooms` | Master kamar: tabel, ubah catatan/aktif, penanganan konflik versi |
| `/h/:kode/appearance` | Tema warna hotel |
