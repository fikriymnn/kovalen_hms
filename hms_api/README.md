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
docker compose -f docker/compose.dev.yml exec api npm run db:migrate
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
npm run db:migrate       # buat/jalankan migrasi + generate Prisma Client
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
- **Klien web** mengirim header `X-Auth-Mode: cookie`: refresh token disimpan di cookie httpOnly `hms_rt` (SameSite=Strict, path `/api/v1/auth`) dan tidak ada di body; `/auth/refresh` dan `/auth/logout` membaca cookie itu. Klien mobile tetap memakai body
- Setiap properti di profil membawa `theme` (setting `appearance.theme`: `maroon`, `navy`, `hutan`, `laut`, `emas`, `terakota`, `terang`), supaya semua user mendapat tema hotelnya walau tanpa izin baca pengaturan

Uji di Scalar: panggil `POST /auth/login`, salin `accessToken`, isi di bagian **Authentication → Bearer**.

### Hotel aktif dan izin

Endpoint per hotel wajib header `X-Property-Id` berisi `user.properties[].id` dari respons login. Server memastikan user punya role aktif di hotel itu, lalu mengecek izinnya:

```ts
router.patch('/:id', requireAuth(tokens), requireProperty(access), requirePermission('room', 'update'), controller.update);
```

- Role per hotel (`UserPropertyRole`) menimpa role tingkat organisasi (`UserOrgRole`)
- Izin dibaca dari database setiap request, jadi perubahan role langsung berlaku tanpa login ulang
- `user.properties[].permissions` di respons login dan `/auth/me` berisi daftar izin per hotel (`"room:update"`) untuk menyembunyikan menu di aplikasi

| Endpoint | Izin | Fungsi |
| --- | --- | --- |
| `GET /api/v1/roles/catalog` | `role:read` | Katalog fitur, aksi dan aksi approval untuk layar matriks izin |
| `GET /api/v1/roles` | `role:read` | Daftar role organisasi |
| `GET /api/v1/roles/{id}` | `role:read` | Detail: izin dan batas approval |
| `POST /api/v1/roles` | `role:create` | Buat role |
| `PATCH /api/v1/roles/{id}` | `role:update` | Ubah role (wajib `version`) |
| `DELETE /api/v1/roles/{id}` | `role:delete` | Hapus role buatan sendiri yang tidak dipakai |

Aturan role:

- Hanya role dengan level **lebih besar** (lebih rendah jabatannya) dari level Anda yang bisa dibuat, diubah, atau dihapus
- Izin yang diberikan harus Anda miliki sendiri (anti eskalasi)
- Role Owner tidak bisa diubah siapa pun; role bawaan tidak bisa dihapus, cukup dinonaktifkan
- Batas approval per role (misal `folio.void` maksimal Rp 500.000) disimpan sekarang, dipakai modul folio di Fase 1

### User

| Endpoint | Izin | Fungsi |
| --- | --- | --- |
| `GET /api/v1/users` | `user:read` | User yang punya akses ke hotel aktif |
| `GET /api/v1/users/{id}` | `user:read` | Detail + semua akses |
| `POST /api/v1/users` | `user:create` | Buat user + akses awal; password sementara dikembalikan sekali |
| `PATCH /api/v1/users/{id}` | `user:update` | Ubah data / nonaktifkan (wajib `version`) |
| `PUT /api/v1/users/{id}/property-role` | `user:update` | Set/cabut role di hotel aktif |
| `PUT /api/v1/users/{id}/organization-role` | `user:update` | Set/cabut role tingkat organisasi |
| `POST /api/v1/users/{id}/reset-password` | `user:update` | Password sementara baru, kunci dibuka, sesi dicabut |

Aturan user:

- Hanya user yang **semua** rolenya berlevel di bawah Anda yang bisa dikelola; tidak bisa mengelola akun sendiri
- Role yang diberikan harus berlevel di bawah Anda dan semua izinnya Anda miliki
- Role tingkat organisasi hanya bisa diberikan oleh pemegang role tingkat organisasi
- Manajer dengan role khusus satu hotel hanya melihat user hotel itu
- User baru dan user yang direset wajib ganti password saat login
- User yang dinonaktifkan langsung kehilangan akses: sesi dicabut dan access token lama ditolak

### Master data hotel

Semua endpoint berlaku untuk hotel di header `X-Property-Id`.

| Endpoint | Izin | Keterangan |
|---|---|---|
| `GET/PATCH /api/v1/property` | `property:read` / `property:update` | Profil hotel aktif (kode dan mata uang dasar tidak bisa diubah) |
| `/api/v1/buildings` | `building:*` | Gedung |
| `/api/v1/floors` | `floor:*` | Lantai; filter `?buildingId=` |
| `/api/v1/room-types` | `room_type:*` | Tipe kamar; nama dua bahasa `{ id, en }` |
| `/api/v1/rooms` | `room:*` | Kamar; filter `?roomTypeId= &floorId= &hkStatus=` |
| `POST /api/v1/rooms/bulk` | `room:create` | Banyak kamar sekaligus, misal 101–120 (maks. 200) |
| `/api/v1/departments` | `department:*` | Departemen USALI; filter `?category=` |
| `/api/v1/cost-centers` | `cost_center:*` | Cost center; filter `?departmentId=` |

Setiap resource punya `GET /` (daftar), `GET /{id}`, `POST /` dan `PATCH /{id}`. Aturannya sama untuk semua:

- Tidak ada hapus. Nonaktifkan dengan `PATCH { version, isActive: false }`; data nonaktif muncul di daftar dengan `?includeInactive=true`
- Tidak bisa menonaktifkan data yang masih dipakai data aktif lain (409 `IN_USE`), misal tipe kamar yang masih punya kamar aktif
- Rujukan (`buildingId`, `roomTypeId`, ...) harus milik hotel aktif dan masih aktif (400 `INVALID_REFERENCE`)
- Kode/nomor kamar yang sudah dipakai ditolak 409 `DUPLICATE_VALUE`
- Setiap tambah/ubah tercatat di audit log beserta nilai sebelum dan sesudah
- Status housekeeping kamar tidak diubah di sini, tapi lewat modul housekeeping nanti

Menambah master data baru cukup satu definisi `CrudResource` di `src/modules/master-data/resources.ts` (lihat `src/core/crud/crud.ts`).

### Settings, penomoran dokumen, business date

| Endpoint | Izin | Keterangan |
|---|---|---|
| `GET /api/v1/settings?group=` | `setting:read` | Semua setting hotel; yang belum diubah memakai default |
| `PUT /api/v1/settings/{key}` | `setting:update` | Ubah nilai `{ value }`, divalidasi sesuai tipe |
| `DELETE /api/v1/settings/{key}` | `setting:update` | Kembali ke default |
| `GET /api/v1/settings/{key}/history` | `setting:read` | Riwayat perubahan |
| `GET /api/v1/numbering` | `setting:read` | Format, counter, dan contoh nomor berikutnya per jenis dokumen |
| `POST /api/v1/numbering/preview` | `setting:read` | Uji format tanpa menyimpan |
| `PUT/DELETE /api/v1/numbering/{docType}` | `setting:update` | Ubah format / kembali ke default |
| `PUT /api/v1/numbering/{docType}/next-number` | `setting:update` | Lanjutkan nomor dari sistem lama (hanya boleh naik) |
| `GET /api/v1/business-date` | `business_date:read` | Tanggal operasional hotel |

Format nomor disusun dari token `{PROP}` `{YYYY}` `{YY}` `{MM}` `{DD}` `{SEQ}` / `{SEQ:5}` plus teks bebas, misal `INV/{PROP}/{YY}{MM}/{SEQ:5}` → `INV/HDK01/2611/00001`. Reset: `NEVER`, `YEARLY`, `MONTHLY`, `DAILY`; format dengan reset wajib memuat tanggal periodenya agar tidak ada nomor kembar. Tanggal diambil dari business date, bukan jam komputer.

Di kode:

- `nextDocumentNumber(tx, propertyId, 'INVOICE')`: panggil di transaksi yang sama dengan pembuatan dokumen. Bila transaksi batal, nomor tidak terpakai (tidak ada lompatan); transaksi bersamaan tidak mendapat nomor kembar
- `getSetting(db, propertyId, SETTINGS.roundingUnit)`: nilai bertipe, default bila belum diubah. Setting baru ditambah di `src/core/settings/catalog.ts`
- `getBusinessDate(db, propertyId)` dan `advanceBusinessDate(tx, propertyId, expected)` (untuk night audit). Database menolak business date mundur, melompat, atau dihapus

### Akuntansi

| Endpoint | Izin | Keterangan |
|---|---|---|
| `/api/v1/accounts` | `account:*` | Chart of accounts (CRUD standar); filter `?type= &isPostable=` |
| `GET /api/v1/fiscal-periods?year=` | `fiscal_period:read` | Periode fiskal bulanan |
| `POST /api/v1/fiscal-periods/years` | `fiscal_period:update` | Buka tahun buku (12 periode) |
| `POST /api/v1/fiscal-periods/{id}/close` | `fiscal_period:update` | Tutup buku bulanan |
| `POST /api/v1/fiscal-periods/{id}/reopen` | `fiscal_period:approve` | Buka kembali (wajib alasan) |
| `POST /api/v1/fiscal-periods/{id}/lock` | `fiscal_period:approve` | Kunci permanen setelah audit |
| `GET /api/v1/journals` | `journal:read` | Daftar jurnal; filter tanggal, modul, status, akun, kata kunci; halaman |
| `GET /api/v1/journals/{id}` | `journal:read` | Detail beserta baris |
| `POST /api/v1/journals` | `journal:create` | Jurnal manual |
| `POST /api/v1/journals/{id}/reverse` | `journal:approve` | Reversal jurnal manual |
| `GET /api/v1/reports/trial-balance?from=&to=` | `journal:read` | Neraca saldo |

Aturan:

- Jurnal: minimal 2 baris, tiap baris tepat satu sisi, debit = kredit, akun postable dan aktif, periode OPEN, tanggal tidak melewati business date. Nomor dari format JOURNAL
- Jurnal tidak pernah diubah atau dihapus. Koreksi lewat reversal (debit/kredit ditukar, jurnal asal menjadi REVERSED). Jurnal dari modul lain (folio, POS, ...) dikoreksi lewat modulnya
- Periode: tutup buku berurutan dan hanya bulan yang sudah lewat; buka kembali hanya periode tertutup terakhir; kunci permanen berurutan dan tidak bisa dibuka lagi
- COA: akun induk harus akun header (`isPostable: false`); akun yang sudah bertransaksi tidak bisa diubah tipe, saldo normal, atau sifat postable-nya; akun bersaldo tidak bisa dinonaktifkan
- Trial balance: akun neraca kumulatif, akun laba rugi sejak 1 Januari. Laba rugi tahun sebelumnya yang belum dijurnal tutup buku tampil sebagai baris `—` agar tetap seimbang
- Pengaman database: jurnal ke periode yang tidak OPEN ditolak, akun di baris jurnal harus postable dan milik hotel yang sama, periode LOCKED tidak bisa diubah, periode tidak bisa dihapus

Di kode, semua jurnal (termasuk dari modul lain nanti) dibuat lewat `postJournal(tx, ...)` dan dibalik lewat `reverseJournal(tx, ...)` di `src/core/accounting/journal.service.ts`.

### Pajak dan posting

| Endpoint | Izin | Keterangan |
|---|---|---|
| `/api/v1/tax-types` | `tax:*` | Tipe pajak (CRUD standar) beserta riwayat tarif |
| `POST /api/v1/tax-types/{id}/rates` | `tax:update` | Jadwalkan tarif baru `{ ratePercent, base, rounding, scale, effectiveFrom }` |
| `DELETE /api/v1/tax-types/{id}/rates/{rateId}` | `tax:update` | Batalkan tarif terjadwal yang belum berlaku |
| `/api/v1/transaction-codes` | `transaction_code:*` | Transaction code (CRUD standar); filter `?group=`; `missingRules` menunjukkan rule yang kurang |
| `PUT /api/v1/transaction-codes/{id}/taxes` | `transaction_code:update` | Pajak yang melekat |
| `PUT /api/v1/transaction-codes/{id}/posting-rules` | `posting_rule:update` | Akun debit/kredit per komponen (`BASE` dan tiap kode pajak) |
| `POST /api/v1/transaction-codes/{id}/preview` | `transaction_code:read` | Simulasi pajak dan jurnal tanpa menyimpan |

Cara hitung:

- Pajak dihitung berurutan (`sequence`). Dasar `NET` = harga dasar, `NET_PLUS_PREVIOUS` = harga + pajak sebelumnya. Default: service 10%, lalu PBJT 10% dari harga + service (total 21%)
- Harga nett (`priceIncludesTax`): harga dasar dihitung mundur dan selisih pembulatan diserap harga dasar, sehingga total selalu persis
- Nilai negatif (koreksi) membalik pajak yang sama persis dan membalik sisi jurnal
- Tarif bertanggal: tidak pernah diubah dan tidak berlaku surut. Tarif baru dijadwalkan, tarif lama otomatis berakhir sehari sebelumnya. Transaksi memakai tarif pada tanggalnya
- Grup pembayaran, deposit, paid out dan transfer tidak boleh berpajak
- Jurnal otomatis menggabungkan baris yang akunnya sama, dan departemen hanya dipasang di akun laba rugi

Di kode: `postTransaction(tx, { propertyId, code: 'RM', amount, date, description, sourceModule, sourceId, createdBy })` di `src/core/posting/posting.service.ts`. Dipanggil di transaksi yang sama dengan dokumen sumbernya (folio, bill POS, ...).

COA seed bertingkat: akun header (tidak bisa diposting) `1` Aset → `11` Kas & Setara Kas → `1100` Kas Front Office, dan seterusnya.

### Reservasi (Fase 1)

| Endpoint | Izin | Keterangan |
|---|---|---|
| `/api/v1/guests` | `guest:*` | Profil tamu tingkat organisasi; `?q=` cari nama/telepon/email/identitas |
| `GET /api/v1/guests/duplicates` | `guest:read` | Cek profil ganda `?phone=&email=&idNumber=` |
| `/api/v1/rate-plans` | `rate_plan:*` | Rate plan (CRUD standar) + kebijakan batal & deposit |
| `PUT /api/v1/rate-plans/{id}/prices` | `rate_plan:update` | Harga dasar per tipe kamar: hari kerja, akhir pekan, extra adult/child |
| `GET/PUT /api/v1/rate-plans/{id}/days` | `rate_plan:read/update` | Harga khusus, stop sell, min stay per rentang tanggal |
| `GET /api/v1/availability?from&to` | `reservation:read` | Kamar tersedia per tipe per malam (maks 62 malam) |
| `POST /api/v1/reservations/quote` | `reservation:read` | Hitung harga + service + pajak + deposit tanpa menyimpan |
| `/api/v1/reservations` | `reservation:create/read/update` | Daftar (filter `status`, `arrivalFrom/To`, `stayDate`, `q`), detail, buat, ubah |
| `POST /api/v1/reservations/{id}/confirm` | `reservation:update` | TENTATIVE → CONFIRMED |
| `GET /api/v1/reservations/{id}/cancel-preview` | `reservation:read` | Denda bila dibatalkan sekarang |
| `POST /api/v1/reservations/{id}/cancel` | `reservation:update` | Batal; `waivePenalty` butuh `reservation:approve` |
| `PUT /api/v1/reservations/{id}/rooms/{lineId}/room` | `reservation:update` | Assign / lepas kamar |
| `POST /api/v1/reservations/{id}/deposits` | `reservation:update` | Terima deposit (jurnal otomatis), status → GUARANTEED |
| `GET /api/v1/reservations/{id}/history` | `reservation:read` | Riwayat perubahan dari audit log |

Aturan:

- Harga per malam dikunci saat disimpan (`reservation_nights`); perubahan harga rate plan tidak mengubah reservasi yang sudah ada
- Malam akhir pekan dari setting `reservation.weekendNights` (default Jumat & Sabtu). Extra adult dihitung di atas `baseOccupancy` tipe kamar
- Ditolak bila: kedatangan sebelum business date, lebih dari 90 malam, melebihi okupansi tipe kamar, ada malam stop sell, kurang dari min stay, atau rate plan belum punya harga untuk tipe itu
- Harga manual per malam butuh izin `reservation:approve`
- Overbooking: kunci per tipe kamar + cek per malam di dalam transaksi. Batas tambahan dari setting `reservation.overbookingLimit` (default 0)
- Kamar dobel dijaga database (exclusion constraint): satu kamar tidak bisa dipakai dua reservasi aktif pada malam yang tumpang tindih
- Denda batal: gratis bila dibatalkan minimal `freeCancelDays` hari sebelum kedatangan; selain itu `FIRST_NIGHT`, `PERCENT` atau `FULL` (termasuk pajak). Denda dicatat di reservasi; penagihannya lewat folio (langkah 1.2)
- Deposit tidak bisa diubah atau dihapus (dijaga database); koreksi lewat refund di modul kasir

Seed demo: rate plan `BAR` (room only), `BB` (+ sarapan Rp 150.000) dan `NRF` (BAR −10%, non-refundable, deposit penuh), serta kode deposit `DEP`, `DEPTRF`, `DEPCARD`, `DEPQRIS`.

### Front desk: check-in, folio, kasir (Fase 1)

| Endpoint | Izin | Keterangan |
|---|---|---|
| `POST /api/v1/reservations/{id}/check-in` | `stay:create` | Check-in kamar yang sudah di-assign; bisa sekaligus melengkapi identitas tamu |
| `POST /api/v1/stays/walk-in` | `stay:create` + `reservation:create` | Reservasi + check-in sekaligus |
| `GET /api/v1/stays?view=in_house\|arrivals\|departures` | `stay:read` | Kamar menginap / datang / keluar hari ini, dengan saldo folio |
| `POST /api/v1/stays/{id}/check-out` | `stay:update` | Semua folio kamar harus saldo nol |
| `POST /api/v1/stays/{id}/move` | `stay:update` | Pindah kamar (kamar lama → kosong kotor) |
| `POST /api/v1/stays/{id}/departure` | `stay:update` | Perpanjang / persingkat |
| `POST /api/v1/stays/room-charges` | `business_date:update` | Posting room charge business date (sementara manual; nanti oleh night audit) |
| `/api/v1/folios` | `folio:read/create` | Daftar folio reservasi, detail, folio tambahan |
| `POST /api/v1/folios/{id}/charges` | `folio:create` | Tagihan (ROOM, FNB, OTHER_REVENUE, PAID_OUT) + jurnal otomatis |
| `POST /api/v1/folios/{id}/payments` | `folio:create` | Pembayaran (grup PAYMENT, termasuk city ledger `CL`) |
| `POST /api/v1/folios/{id}/refunds` | `folio:update` | Refund saldo kredit (kelebihan bayar / sisa deposit), dibatasi approval limit `folio.refund` |
| `POST /api/v1/folio-lines/{id}/void` | `folio:update` | Void di business date yang sama, dibatasi approval limit `folio.void` |
| `POST /api/v1/folio-lines/{id}/transfer` | `folio:update` | Pindah tagihan ke folio lain |
| `/api/v1/cashier-shifts` | `cashier_shift:*` | Buka/tutup shift, rekap per metode bayar, selisih kas |

Aturan:

- Check-in: hanya di hari kedatangan, kamar wajib siap (VC/INS), identitas wajib bila `frontOffice.requireGuestIdOnCheckIn`. Tiap kamar mendapat folio; deposit reservasi dipindah ke folio pertama dengan kode `DEPAPP` (Dr Deposit Tamu / Cr Guest Ledger)
- Pembayaran dan deposit wajib dalam shift kasir yang terbuka (setting `finance.cashierShiftRequired`, default aktif). Uang tunai seharusnya = modal awal + pembayaran kode bertanda `isCash`
- Baris folio append-only (dijaga database). Void membuat baris + jurnal pembalik; setelah night audit koreksi lewat adjustment
- Batas void dan refund per role (approval limit `folio.void`, `folio.refund`): Owner & GM tanpa batas, FO Manager Rp 5.000.000, role lain tidak bisa sampai diberi batas di menu Role
- Check-out: semua folio saldo nol (sisa tagihan perusahaan dibayar dengan kode `CL`), folio ditutup dengan nomor invoice, kamar menjadi kosong kotor. Keluar lebih awal: malam sisa dilepas
- Folio tertutup tidak bisa dibuka atau diberi baris baru, dan folio hanya bisa ditutup bila saldonya nol (dijaga database)

### Lisensi

| Endpoint | Izin | Keterangan |
|---|---|---|
| `GET /api/v1/license/status` | tanpa login | Status ringkas untuk banner di layar login |
| `GET /api/v1/license` | `license:read` (role organisasi) | Detail: masa berlaku, hotel & batas kamar, modul, peringatan |
| `POST /api/v1/license` | `license:update` (role organisasi) | Pasang/perbarui lisensi `{ license: "KHMS1...." }` |

- File lisensi `KHMS1.<payload>.<tanda tangan>` ditandatangani Ed25519 oleh Kovalen Cloud Hub. Server hotel hanya memegang public key: verifikasi offline, tidak bisa dipalsukan atau diedit
- Subscription: peringatan 30 hari sebelum berakhir, masa tenggang 14 hari, lalu **read-only**. Perpetual: setelah masa maintenance tetap jalan penuh (update dan support berhenti)
- Read-only: semua `GET` (data, laporan, export) tetap jalan; perubahan data ditolak `403 LICENSE_READ_ONLY`. Login, ganti password dan pasang lisensi tetap bisa
- Hotel yang tidak tercakup lisensi read-only; kamar aktif tidak boleh melebihi batas (`403 LICENSE_ROOM_LIMIT`)
- Jam server dimundurkan lebih dari 12 jam dari waktu terakhir yang tercatat → read-only sampai jam dibetulkan. Memasang lisensi baru dari Kovalen memulihkan deteksi ini
- Semua respons `/api/v1` membawa header `X-License-Status` dan `X-License-Mode`

Pengembangan:

```bash
npm run license:issue -- --org KDG --property HDK01:60 --property HDK02:20 --install            # lisensi demo
npm run license:issue -- --org KDG --property HDK01:60 --from 2025-01-01 --days 30 --install   # uji kedaluwarsa
npm run license:issue -- --org KDG --property HDK01:60 --model PERPETUAL --install              # perpetual
npm run license:keygen                                                                          # key production (Cloud Hub)
```

Seed sudah memasang lisensi demo 1 tahun. Key dev tertanam di kode dan ditolak di production, jadi lisensi dev tidak pernah berlaku di hotel.

### Realtime (Socket.IO)

Path `/api/realtime` di port API yang sama. Alur klien:

```js
const socket = io('http://server-hotel:3000', { path: '/api/realtime', auth: { token: accessToken } });
await socket.emitWithAck('property:join', propertyId);         // { ok: true } atau { ok: false, code }
socket.on('hms:event', (e) => { /* e.type, e.propertyId, e.payload → ambil data terbaru via REST */ });
await socket.emitWithAck('auth:refresh', accessTokenBaru);      // sebelum access token habis
```

- Koneksi memakai access token yang sama dengan REST; akses hotel dicek seperti header `X-Property-Id`
- Event hanya dikirim ke socket yang bergabung ke hotel itu dan punya izin `<fitur>:read`. Event tanpa hotel (misal `license.updated`) dikirim ke semua
- Payload minimal (`id`, `version`, `key`): klien mengambil data terbaru lewat REST
- Event hanya dikirim setelah perubahan **berhasil disimpan**. Di handler: `queueEvent(res, { type, propertyId, feature, payload })`. CRUD factory sudah otomatis (`<entity>.created` / `<entity>.updated`)
- Saat access token habis server memutus koneksi (`auth:expired`); klien tersambung ulang dengan token baru lalu mengambil ulang data yang sedang ditampilkan
- Event juga diteruskan lewat Redis bila API berjalan lebih dari satu proses

### Outbox sinkronisasi Cloud Hub

- `enqueueOutbox(tx, { propertyId, entity, entityId, operation, payload })` di transaksi yang sama dengan perubahan data: antrean ikut batal bila transaksi batal, dan tetap ada bila server mati setelah commit
- Saat ini dicatat: profil hotel (`property`) dan lisensi terpasang (`license`)
- Worker BullMQ mengirim antrean setiap `OUTBOX_INTERVAL_SECONDS` bila `CLOUD_HUB_URL` diisi. Gagal → dicoba lagi dengan jeda 30 dtk, 1, 2, 4 menit … maksimal 1 jam. Dua worker tidak pernah mengirim baris yang sama
- `GET /api/v1/sync/status` (`setting:read`): jumlah antrean, yang gagal, kiriman terakhir, error terakhir
- Kontrak endpoint Cloud Hub (`POST <CLOUD_HUB_URL>/v1/sync/batch`) difinalkan di Fase 3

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
| `npm run db:migrate` | Buat dan jalankan migrasi, lalu generate Prisma Client (pengembangan) |
| `npm run db:deploy` | Jalankan migrasi (produksi) |
| `npm run db:seed` | Isi data hotel demo (dilewati jika sudah ada) |
| `npm run db:reset` | Hapus semua data dan jalankan ulang migrasi; lanjutkan dengan `npm run db:seed` (hanya development) |
| `npm run license:issue` | Terbitkan lisensi dev (lihat bagian Lisensi) |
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
├── core/             # config, errors, infra, logger, openapi, auth, crud
└── modules/<fitur>/  # <fitur>.routes / controller / service / repository / schema
```

Desain lengkap: [docs/03-desain-fase-0.md](../docs/03-desain-fase-0.md).
