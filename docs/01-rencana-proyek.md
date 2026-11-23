# Rencana Proyek — Kovalen Hotel Management System

20 Nov 2026 · Fikri

Kovalen HMS adalah sistem manajemen hotel terintegrasi dari reservasi sampai laporan keuangan, dijual sebagai lisensi on-premise per hotel oleh Kovalen Teknologi dan tetap berjalan saat internet putus. Setiap transaksi operasional (kamar, F&B, laundry, MICE) otomatis menjadi jurnal akuntansi, sehingga back office tidak perlu input ulang.

## Ringkasan dan prinsip

**Target pasar:** hotel bintang 2–4, resort, boutique hotel, dan grup hotel kecil di Indonesia; arsitektur siap untuk properti internasional (multi-mata uang, multi-bahasa).

**Prinsip desain:**

- **Satu sumber kebenaran:** folio tamu, POS outlet dan akuntansi memakai database yang sama; tidak ada ekspor-impor antar modul.
- **Standar industri:** alur Front Office mengikuti praktik PMS internasional (Opera/Protel-style), laporan keuangan mengikuti USALI 11th edition.
- **Double-entry wajib:** setiap posting punya pasangan debit-kredit lewat aturan posting yang bisa diatur, bukan dikodekan mati.
- **Audit trail penuh:** tidak ada hapus; koreksi lewat void/reversal dengan alasan dan nama user.
- **On-premise, offline-first:** server lokal di hotel, semua perangkat lewat LAN; internet hanya untuk OTA, booking engine, backup cloud dan update.
- **Bilingual sejak awal:** Indonesia dan English, siap tambah bahasa lain tanpa ubah kode.
- **Multi-properti opsional:** satu instalasi bisa melayani beberapa hotel dalam satu grup.
- **Bertahap:** inti PMS + akuntansi dulu, integrasi eksternal menyusul (lihat Roadmap).

## Peta Modul

Semua modul bermuara ke satu buku besar:

```
Distribusi & tamu          Front Office            Back Office Accounting
- Booking engine   ──────▶ - Reservasi             - Income audit
- Channel manager  booking - Front desk     ┌────▶ - General Ledger
- Rate & revenue           - Kasir & folio  │      - AR / City Ledger
- Guest app                - Night audit ───┘      - Accounts Payable
                                ▲                  - Kas & bank
                                │ charge ke folio  - Aset & pajak
Operasional ────────────────────┘                        ▲
- Housekeeping, Engineering, POS restoran,               │ biaya, hutang
  Banquet / MICE, Spa & rekreasi           Modul pendukung
                                           - Purchasing & stok
                                           - HR & Payroll
```

Reservasi masuk dari kanal distribusi ke Front Office; charge operasional masuk ke folio; Night Audit mengirim pendapatan harian ke Income Audit lalu ke General Ledger; pembelian dan payroll masuk lewat AP dan jurnal biaya.

Daftar fitur lengkap per modul dengan kode backlog ada di [02-katalog-fitur.md](02-katalog-fitur.md).

## Front Office (PMS inti)

Front Office adalah jantung sistem: semua pendapatan kamar dan charge tamu lahir di sini, lalu ditutup harian lewat Night Audit.

### Reservasi

- Reservasi individu, grup (block/allotment dengan rooming list), dan korporat/travel agent dengan contract rate.
- Status: Tentative, Confirmed, Guaranteed, Waitlist, No-show, Cancelled; deposit dan guarantee (kartu kredit, transfer, VA).
- Availability calendar dan room rack visual (drag-and-drop pindah kamar/tanggal).
- Overbooking control per room type, release date allotment, cut-off grup.
- Profil tamu (guest profile) dengan riwayat menginap, preferensi, VIP level, blacklist.
- Konfirmasi otomatis via email/WhatsApp, kebijakan pembatalan dan penalti otomatis.

### Front Desk

- Check-in: walk-in, pre-registered, early check-in; scan KTP/paspor (OCR), registration card digital dengan tanda tangan di tablet.
- Room assignment otomatis berdasarkan preferensi dan status housekeeping; upgrade/downgrade dengan log alasan.
- Room move, extend, early/late check-out, split stay dengan rate berbeda.
- Kunci kamar: integrasi encoder kartu (VingCard/Salto/lokal) — fase lanjut.
- Concierge dan guest request (taksi, wake-up call, lost & found, pesan untuk tamu).

### Kasir dan Folio

- Multi-folio per tamu (window A/B/C): kamar ke perusahaan, ekstra ke tamu; routing instruction otomatis.
- Posting charge manual dan otomatis (dari POS outlet, laundry, minibar, telepon).
- Pembayaran: tunai, kartu, QRIS, transfer, VA, voucher, city ledger (tagihan ke perusahaan), multi-mata uang dengan kurs harian.
- Deposit/advance payment, refund, void dan rebate dengan approval.
- Invoice dan folio PDF, e-receipt, pajak hotel (PB1/PBJT 10%) dan service charge otomatis.
- Cashier shift: buka/tutup kas, cashier report, setoran ke Income Audit.

### Night Audit

- Proses akhir hari: posting room & tax otomatis, cek no-show, rollover business date.
- Laporan wajib: Manager Flash Report, Occupancy, ADR, RevPAR, Trial Balance harian, High Balance, Rate Variance.
- Kunci tanggal: transaksi setelah audit masuk business date berikutnya; koreksi hari lalu hanya lewat adjustment.

## Distribusi dan Revenue Management

Modul ini menentukan berapa harga kamar dijual dan di kanal mana, lalu menjaga inventori tetap sinkron agar tidak terjadi double-booking.

- **Rate management:** rate plan (BAR, Room Only, Breakfast, Non-refundable, Corporate, Package), derived rate (BAR − 10%), musim dan hari khusus, minimum/maximum stay, closed to arrival/departure.
- **Package:** kamar + breakfast/spa/transfer, dengan alokasi pendapatan per departemen (penting untuk USALI).
- **Booking engine web** (Next.js): pemesanan langsung di situs hotel, pembayaran online (Midtrans/Xendit), promo code, multi-bahasa.
- **Channel manager:** sinkron availability, rate dan reservasi dua arah dengan OTA (Traveloka, Tiket.com, Agoda, Booking.com, Expedia). Keputusan: Fase 3, lewat integrasi ke channel manager pihak ketiga yang dipakai hotel (koneksi langsung ke OTA butuh sertifikasi per OTA). Saat internet putus, perubahan diantrekan dan dikirim begitu online.
- **Revenue dashboard:** pickup report, pace vs tahun lalu, forecast okupansi 90 hari, rekomendasi harga berbasis okupansi (rule-based dulu, model AI di fase lanjut).
- **Allotment travel agent/korporat:** kontrak, kuota, release period, komisi.

### Mode distribusi per hotel

| Mode | Untuk hotel yang | Cara kerja |
| --- | --- | --- |
| Manual | Belum punya channel manager | Alokasi kamar per OTA, input cepat reservasi OTA, baca email konfirmasi OTA |
| Channel manager | Sudah berlangganan STAAH, SiteMinder, dll. | Stok, harga dan reservasi tersinkron otomatis lewat integrasi |

Kode memakai pola adapter: inti sistem memanggil satu antarmuka (`pushAvailability()`, `pushRates()`, `pullReservations()`), tiap vendor punya adapter sendiri (`ManualAdapter`, `StaahAdapter`, `SiteMinderAdapter`). Hotel berlangganan channel manager langsung ke vendornya; Kovalen membangun integrasi sekali per vendor, lalu tiap hotel cukup mapping ID properti, room type dan rate plan.

### Pengujian integrasi channel manager

1. Simulator buatan sendiri (mock API vendor) — tidak butuh klien.
2. Sandbox vendor setelah diterima sebagai partner — tidak butuh klien.
3. Sertifikasi vendor — tidak butuh klien.
4. Pilot bertahap di hotel pertama: satu arah (terima reservasi saja) → dua arah dengan buffer kamar → penuh.

Skenario wajib di simulator: booking/ubah/cancel, pesan duplikat, pesan tidak berurutan, internet putus, timeout/error vendor, mapping salah.

## Operasional

Modul operasional memakai aplikasi mobile untuk staf lapangan dan memposting semua charge langsung ke folio tamu.

### Housekeeping (app mobile)

- Status kamar real-time: Vacant Clean, Vacant Dirty, Occupied Clean/Dirty, Inspected, Out of Order, Out of Service.
- Penugasan room attendant otomatis per lantai/kredit, checklist pembersihan, inspeksi supervisor.
- Discrepancy report (status FO vs HK: skip, sleep-out), linen dan amenities tracking.
- Minibar dan laundry: posting dari HP langsung ke folio; lost & found dengan foto.

### Engineering / Maintenance

- Work order dari tamu, HK atau FO; prioritas, SLA, foto sebelum-sesudah.
- Preventive maintenance terjadwal (AC, genset, lift, kolam) dan aset per kamar.
- Kamar OOO otomatis keluar dari inventori jual selama perbaikan.
- Log energi (listrik, air, gas) untuk laporan biaya utilitas.

### F&B dan POS Outlet

- POS untuk restoran, bar, room service, pool bar — dibangun baru khusus hotel, terpisah dari produk RMS (POS, KDS, meja, resep, HPP).
- Post to room: cek nama/nomor kamar, tanda tangan tamu, otomatis masuk folio.
- Breakfast check-list per kamar, meal plan dari rate package.

### Banquet / MICE

- Function room booking (diary ruangan), Banquet Event Order (BEO), paket meeting (full-day, half-day).
- Proposal, kontrak, deposit, master folio acara, integrasi dengan block kamar grup.

### Rekreasi (opsional)

- Spa, gym, kolam, tur: booking slot terapis/ruang, komisi terapis, post to room.

## Back Office Accounting

Akuntansi memakai double-entry dengan chart of accounts berbasis USALI, dan menerima jurnal otomatis dari semua modul lewat *posting rules* yang bisa diatur akuntan.

### Income Audit

- Verifikasi pendapatan harian dari Night Audit: room revenue, F&B, other income, pajak, service charge.
- Rekonsiliasi kas kasir, EDC, QRIS dan payment gateway terhadap setoran.
- Persetujuan sebelum jurnal pendapatan diposting ke General Ledger.

### General Ledger

- Chart of accounts USALI (Rooms, F&B, Other Operated Departments, Undistributed Expenses, Fixed Charges), bisa dikustom.
- Jurnal umum, jurnal berulang, jurnal penyesuaian, reversing entry.
- Multi-departemen dan cost center, multi-properti dengan konsolidasi grup.
- Tutup buku bulanan dan tahunan, kunci periode.

### Accounts Receivable (City Ledger)

- Transfer folio check-out ke akun perusahaan/travel agent; credit limit dan term pembayaran.
- Invoice, statement of account, aging (30/60/90+ hari), pengingat otomatis.
- Alokasi pembayaran sebagian, komisi travel agent, write-off dengan approval.
- Guest ledger dan deposit ledger terpisah dari city ledger.

### Accounts Payable

- Faktur supplier dari Goods Receipt (three-way match: PO – GR – invoice).
- Jadwal pembayaran, giro, aging hutang, uang muka supplier.
- PPh 23/4(2) potong saat bayar dengan bukti potong.

### Kas dan Bank

- Multi rekening, petty cash per departemen, transfer antar kas.
- Rekonsiliasi bank (impor mutasi CSV/MT940), cek dan giro.

### Aset Tetap

- Register aset (bangunan, FF&E, kendaraan), penyusutan otomatis garis lurus/saldo menurun, disposal.
- Operating Supplies & Equipment (linen, china, silverware) dengan amortisasi.

### Pajak dan Laporan Keuangan

- PB1/PBJT hotel dan restoran per daerah, PPN untuk pendapatan non-hotel, PPh 21/23/4(2), ekspor untuk e-Bupot/Coretax.
- Laporan: Neraca, Laba Rugi USALI per departemen, Arus Kas, Trial Balance, Budget vs Actual, laporan grup konsolidasi.
- Budgeting dan forecast tahunan per departemen dan akun.

## Modul Pendukung

Modul pendukung menutup sisi biaya dan SDM, sehingga laba rugi per departemen bisa dihitung lengkap.

- **Purchasing:** Purchase Request dari departemen → approval berjenjang → PO → Goods Receipt → invoice ke AP; vendor management dan perbandingan harga.
- **Inventory:** multi-gudang (main store, F&B store, HK store, engineering), stock issue ke departemen sebagai biaya, stock opname, par stock, HPP F&B dari resep.
- **HR dan Payroll:** data karyawan, shift dan roster, absensi GPS + selfie, cuti, lembur, payroll dengan PPh 21 TER, BPJS Kesehatan/Ketenagakerjaan, distribusi service charge ke karyawan, slip gaji digital.
- **CRM dan Loyalty:** segmentasi tamu, poin loyalty, kampanye email/WhatsApp, survei kepuasan pasca check-out, integrasi ulasan.
- **Guest app / web check-in:** pre-check-in online, upload identitas, digital key (fase lanjut), pesan room service dan request.
- **Reporting & BI:** dashboard owner (okupansi, ADR, RevPAR, GOPPAR, biaya per kamar terjual), laporan terjadwal via email, ekspor Excel/PDF.

## Peran dan Hak Akses

Hak akses memakai role dinamis dengan izin per fitur (create/read/update/delete/approve), seperti yang sudah dibangun di RMS, ditambah batasan per properti dan per departemen.

| Peran | Cakupan utama | Approval khas |
| --- | --- | --- |
| Super Admin (Kovalen) | Lisensi, aktivasi, update, support jarak jauh | — |
| Owner / GM | Semua properti milik grup, semua laporan | Rate khusus, write-off, budget |
| Front Office Manager | Reservasi, front desk, kasir, night audit | Rebate, void, room upgrade gratis |
| Receptionist / Kasir | Check-in/out, posting, pembayaran | — |
| Reservation / Sales | Reservasi, grup, kontrak korporat, MICE | Diskon di atas batas |
| Revenue Manager | Rate plan, channel, forecast | — |
| Executive Housekeeper / Room Attendant | Status kamar, tugas, minibar, laundry | Kamar OOO |
| Chief Engineer / Teknisi | Work order, preventive maintenance | — |
| F&B Manager / Kasir outlet | POS outlet, post to room, resep | Void outlet |
| Purchasing / Storekeeper | PR, PO, GR, stok | PO di atas limit |
| Financial Controller / Accountant / Income Auditor | GL, AR, AP, kas-bank, pajak, tutup buku | Jurnal penyesuaian, buka periode |
| HR | Karyawan, absensi, payroll | Lembur, cuti |

Semua aksi sensitif (void, rebate, perubahan rate, buka periode) dicatat di audit log dengan nilai sebelum-sesudah.

## Arsitektur dan Stack Teknis

Sistem dipasang on-premise di tiap hotel: satu server lokal menjalankan backend dan database, semua perangkat staf terhubung lewat LAN, sehingga operasional dan notifikasi tetap jalan walau internet putus.

| Lapisan | Teknologi | Catatan |
| --- | --- | --- |
| Server hotel | Mini PC/server Linux + Docker Compose | Satu per hotel, wajib UPS dan SSD |
| Backend API | Node.js LTS, Express.js, TypeScript | Struktur per fitur (route, controller, service, repository), validasi Zod |
| ORM dan migrasi | Prisma | Uang pakai tipe Decimal, bukan `number` JavaScript |
| Database | PostgreSQL 16 | Backup harian lokal + salinan terenkripsi ke cloud saat online |
| Realtime | Socket.IO di LAN | Notifikasi tetap jalan tanpa internet |
| Job dan antrean | Redis + BullMQ | Night audit, email, laporan terjadwal, antrean sinkron ke cloud |
| App staf (meja) | Web: Vite + React + Tailwind, TanStack Router/Query | FO, reservasi, kasir, back office; dibuka di browser dari server lokal, tanpa instalasi |
| App staf (mobile) | Flutter Android, Riverpod | Housekeeping, engineering, POS tablet, stock opname, dashboard GM, layanan karyawan |
| Cache klien | Drift (SQLite) di aplikasi mobile | Aplikasi mobile tetap bekerja terbatas bila server lokal sempat mati |
| Komponen cloud | Kovalen Cloud Hub di VPS | Booking engine, relay channel manager, lisensi, update, akses owner jarak jauh, layanan data grup |
| Booking engine tamu | Next.js di cloud | Reservasi masuk antrean, ditarik server hotel saat online |
| Rilis dan update | Docker image bertanda versi, GitHub Actions | Update lewat Cloud Hub atau paket offline |
| Bahasa | i18next (web), Flutter gen-l10n (mobile), kunci pesan backend | Indonesia + English, bahasa baru cukup tambah file |

**Aturan desain data yang wajib sejak hari pertama:**

- Setiap tabel transaksi punya `property_id`, agar satu server bisa melayani grup hotel.
- ID unik secara global (misal UUID v7) dan antrean sinkron dua arah ke Cloud Hub, karena fitur grup (CRS, administrasi terpusat, konsolidasi) butuh data lintas server hotel.
- **Business date** terpisah dari tanggal sistem; dikontrol Night Audit.
- Transaksi keuangan *append-only*: koreksi = baris reversal, bukan UPDATE/DELETE.
- Satu tabel `journal_entries` + `journal_lines`; modul lain hanya membuat jurnal lewat posting engine.
- Kunci optimistis untuk inventori kamar agar dua kanal tidak menjual kamar yang sama.
- Teks master (room type, rate plan, paket) disimpan multi-bahasa; folio, registration card dan konfirmasi dicetak dalam bahasa tamu.
- Lisensi terikat ke server (kunci lisensi + sidik perangkat), dengan masa support dan update tahunan.

## Lisensi dan Kontrol Mitra

Semua hotel mitra dikontrol dari satu Super Admin di Kovalen Cloud Hub (seperti RMS), tetapi pengecekan lisensi tetap berjalan di server hotel saat offline, memakai file lisensi bertanda tangan digital.

**Cara kerja:**

1. Super Admin membuat lisensi per hotel: properti, jumlah kamar, modul aktif, jumlah perangkat, tanggal berakhir.
2. Cloud Hub menandatangani lisensi dengan kunci privat Kovalen (Ed25519); server hotel hanya menyimpan kunci publik untuk memverifikasi, jadi lisensi tidak bisa dipalsukan atau diubah.
3. Server hotel mengecek lisensi secara lokal setiap hari, dan *heartbeat* ke Cloud Hub saat online untuk memperpanjang otomatis atau menerima pencabutan.
4. Perpanjangan bisa otomatis (online) atau lewat kode aktivasi yang diketik (untuk hotel yang lama offline).
5. Server mencatat waktu terakhir yang pernah dilihat untuk mendeteksi jam sistem yang dimundurkan.

| Status lisensi | Kondisi | Yang tetap bisa dilakukan hotel |
| --- | --- | --- |
| Aktif | Lisensi berlaku | Semua fitur sesuai modul yang dibeli |
| Peringatan | 30 hari sebelum habis | Semua fitur + banner pengingat ke owner dan GM |
| Masa tenggang | 0–14 hari setelah habis, atau server tidak bisa heartbeat lebih dari 30 hari | Semua fitur + peringatan di setiap login |
| Terbatas | Setelah masa tenggang | Tidak bisa reservasi atau check-in baru; check-out, pembayaran, night audit, laporan dan ekspor data tetap jalan |
| Baca-saja | Lisensi dicabut (misal kontrak diputus) | Lihat dan ekspor data saja |

Sistem tidak pernah langsung terkunci total, karena tamu yang sedang menginap tetap harus bisa check-out dan data akuntansi hotel adalah milik hotel. Perlindungan teknis di on-premise tidak bisa 100%, jadi kontrak lisensi tetap menjadi pengaman utama.

### Dua model lisensi

Kedua model memakai mesin lisensi yang sama; bedanya hanya di field `license_type` dan tanggal yang dicek. Tabel status di atas berlaku untuk model Sewa.

| Aspek | Sewa tahunan (subscription) | Beli putus + maintenance (perpetual) |
| --- | --- | --- |
| Bayar | Biaya per tahun | Sekali di awal + biaya maintenance tahunan |
| Tanggal yang dicek | `valid_until` | `maintenance_until` (sistem sendiri tidak pernah habis) |
| Jika tidak diperpanjang | Status bertahap: peringatan, tenggang, terbatas | Sistem tetap jalan penuh di versi terakhir yang berhak dipasang |
| Update versi | Selalu dapat selama aktif | Hanya versi yang dirilis sebelum `maintenance_until` |
| Support dan remote | Termasuk | Hanya selama maintenance aktif |
| Layanan cloud (booking engine, relay channel manager, backup cloud, akses owner jarak jauh) | Termasuk | Add-on berlangganan terpisah; berhenti jika tidak dibayar, sistem lokal tetap jalan |
| Lanjut setelah berhenti | Bayar perpanjangan, langsung aktif lagi | Bayar maintenance tertunggak atau biaya reaktivasi |
| Pindah model | Sewa bisa dikonversi ke beli putus, sebagian biaya sewa dihitung sebagai potongan | — |

Di Super Admin, setiap hotel menampilkan model lisensi, modul aktif, tanggal habis, status heartbeat, versi server, dan tombol perpanjang/cabut/buat kode aktivasi offline.

## Deployment dan Update

Anda hanya men-deploy ke satu tempat, Kovalen Cloud Hub; server setiap hotel menarik update sendiri lewat agen kecil yang terpasang saat instalasi pertama.

| Komponen | Di mana | Tugas |
| --- | --- | --- |
| Kovalen Cloud Hub | VPS Kovalen (satu deployment, GitHub Actions) | Super Admin, server lisensi, daftar rilis, monitoring, relay support |
| Registry image | GitHub Container Registry (privat) | Menyimpan Docker image API per versi |
| Kovalen Agent | Server hotel, berjalan di Docker | Heartbeat, cek dan pasang update, backup, buka sesi support |
| Paket aplikasi klien | Disimpan di server hotel | Web app disajikan langsung oleh server; APK Android versi terbaru untuk perangkat di LAN |

**Instalasi pertama (sekali per hotel):**

1. Siapkan mini PC dengan image Kovalen yang sudah berisi Linux, Docker dan Agent, lalu kirim ke hotel. Opsi lain: jalankan satu skrip installer di server milik hotel.
2. Teknisi hotel menyambungkan server ke LAN, lalu memasukkan kode aktivasi.
3. Agent mendaftar ke Cloud Hub, mengunduh lisensi dan versi terbaru, lalu menjalankan wizard setup hotel.

**Alur update:**

1. Anda push tag rilis (misal `v1.4.0`) ke GitHub.
2. GitHub Actions menjalankan test, build image, push ke registry, lalu mendaftarkan rilis di Cloud Hub beserta channel (`beta` atau `stable`).
3. Agent di tiap hotel mengecek Cloud Hub setiap jam lewat koneksi keluar (tidak perlu IP publik atau port terbuka di hotel).
4. Update dipasang otomatis di jendela pemeliharaan, misal 03.00 setelah night audit: backup database, `prisma migrate deploy`, health check; gagal → rollback ke versi sebelumnya.
5. Web app otomatis memakai versi terbaru dari server. Aplikasi Android mengecek versi server saat login, lalu mengunduh pembaruan dari server lokal; versi klien yang terlalu lama ditolak oleh API.
6. Rilis bertahap: ke hotel demo dan channel `beta` dulu, `stable` beberapa hari kemudian.
7. Hotel model beli putus hanya ditawari versi yang dirilis sebelum `maintenance_until`.
8. Hotel tanpa internet: paket update offline bertanda tangan digital, dipasang lewat flashdisk.

**Monitoring di Super Admin:** status online, versi server dan klien, hasil backup terakhir, night audit terakhir, ruang disk, error, dan status lisensi untuk semua hotel. Support jarak jauh memakai tunnel terenkripsi yang dibuka hanya setelah hotel menyetujui, dan tercatat di audit log.

## Spesifikasi Server

Server hotel harus fisik di lokasi hotel (bukan VPS), karena tujuannya tetap jalan saat internet putus; hanya Kovalen Cloud Hub yang memakai VPS.

| Ukuran hotel | Server lokal | Penyimpanan | Pendukung |
| --- | --- | --- | --- |
| Sampai 50 kamar | Mini PC, CPU kelas Core i5/Ryzen 5 terbaru, RAM 16 GB | NVMe 512 GB + SSD 1 TB terpisah untuk backup | UPS 1 kVA, router dengan port LAN cukup |
| 50–150 kamar | PC/tower server, Core i7/Ryzen 7, RAM 32 GB | 2 × NVMe 1 TB (RAID 1) + disk backup | UPS 1,5–2 kVA |
| Lebih dari 150 kamar | Server entry-level dengan RAM ECC 32–64 GB, dua power supply | 2 × SSD enterprise (RAID 1) + NAS backup | UPS online, rak kecil, pendingin |
| Kovalen Cloud Hub | VPS 2 vCPU, 4 GB RAM, 80 GB SSD untuk awal; naik sesuai jumlah hotel | Snapshot harian dari penyedia | Data center Indonesia atau Singapura |

Spesifikasi ini usulan awal; uji beban di hotel demo sebelum dijadikan syarat minimum di kontrak.

## Usulan Harga Lisensi

Acuan pasar: PMS cloud umumnya $4–$15 per kamar per bulan; lisensi on-premise dibayar di muka dengan maintenance tahunan sekitar 15–25% dari harga lisensi ([Smart Order](https://www.smartorder.ai/resources/id/blog/hotel-pms-pricing-comparison-2026-id/), [Stayntouch](https://www.stayntouch.com/articles/?p=83)). Harga vendor lokal Indonesia jarang dipublikasikan, jadi angka di bawah adalah usulan yang perlu divalidasi ke calon klien.

| Komponen | Usulan | Contoh hotel 40 kamar |
| --- | --- | --- |
| Sewa tahunan | Rp 100.000 per kamar per bulan, dibayar per tahun, minimum 20 kamar | Rp 48 juta per tahun |
| Beli putus | Sekitar 2,5 tahun nilai sewa | Rp 120 juta sekali bayar |
| Maintenance (beli putus) | 18% dari harga beli per tahun | Rp 21,6 juta per tahun |
| Add-on cloud (beli putus) | Paket tetap per tahun | Ditentukan setelah biaya VPS diketahui |
| Implementasi | Instalasi, import data, pelatihan; per proyek | Terpisah dari lisensi |
| Hardware server | Dibeli hotel, bisa lewat Kovalen | Terpisah dari lisensi |

Biaya channel manager dibayar hotel langsung ke vendor channel manager, bukan ke Kovalen. Biaya integrasi PMS ke vendor channel manager (STAAH, SiteMinder) belum diketahui; tanyakan saat mendaftar program partner, dan jika ada, jadikan add-on "Integrasi Channel Manager".

## Integrasi dan Kepatuhan

Integrasi dibangun lewat lapisan adapter, jadi vendor bisa diganti tanpa mengubah modul inti.

| Area | Integrasi | Prioritas |
| --- | --- | --- |
| Pembayaran | Midtrans, Xendit, QRIS, EDC bank | Fase 1 |
| Notifikasi | Socket.IO di LAN (tanpa internet), Email, WhatsApp Business API, FCM saat di luar hotel | Fase 1 |
| Distribusi | Channel manager (SiteMinder/STAAH), Google Hotel Ads | Fase 3 |
| Kunci kamar | VingCard, Salto, Dormakaba, encoder lokal | Fase 4 |
| Lainnya | PABX/telepon, Wi-Fi hotspot login, TV interaktif | Fase 4 |
| Pajak | Ekspor format e-Bupot/Coretax, laporan PB1 per Pemda | Fase 2 |

Kepatuhan yang perlu diperhatikan sejak awal:

- **UU PDP (UU 27/2022):** data KTP/paspor terenkripsi, persetujuan tamu, masa simpan data, hak hapus.
- **Pelaporan tamu asing:** data WNA disiapkan untuk pelaporan ke Imigrasi (APOA) sesuai aturan yang berlaku.
- **PCI-DSS:** jangan simpan nomor kartu; pakai tokenisasi dari payment gateway.
- **Pajak daerah:** tarif PBJT bisa berbeda per kabupaten/kota, jadi tarif pajak harus master data per properti.
- Detail regulasi ini perlu dicek ulang dengan konsultan pajak/hukum sebelum go-live.

Standar internasional lengkap (USALI, IFRS/PSAK, PCI DSS, OWASP, privacy by design) dijabarkan di bagian 13 Katalog Fitur.

## Roadmap

Hotel demo bisa jalan setelah Fase 1, tutup buku penuh setelah Fase 2.

| Fase | Perkiraan | Isi |
| --- | --- | --- |
| 0 · Fondasi | 1 bulan | Multi-tenant, auth, role dinamis, audit log, master properti dan kamar; chart of accounts USALI, posting engine, business date |
| 1 · PMS inti | 3 bulan | Reservasi, room rack, front desk, folio, kasir, pembayaran, pajak; housekeeping app, night audit, laporan FO harian |
| Gate 1 | — | Hotel demo jalan 30 hari simulasi, night audit tanpa selisih |
| 2 · Back office | 3 bulan | Income audit, GL, AR city ledger, AP, kas dan bank, aset tetap; purchasing, inventory, pajak, laporan keuangan USALI, budget |
| Gate 2 | — | Tutup buku 1 bulan penuh tanpa selisih |
| 3 · Distribusi, outlet | 2–3 bulan | Booking engine, channel manager (via mitra), rate plan, revenue dashboard; POS outlet baru (post to room), banquet dan MICE, spa |
| 4 · Lanjutan | 3 bulan | HR dan payroll, CRM dan loyalty, guest app, web check-in; door lock, PABX, BI grup, rekomendasi harga berbasis AI |

Total perkiraan 12–13 bulan untuk satu developer penuh waktu dengan bantuan AI; durasi ini asumsi awal dan perlu dikalibrasi setelah Fase 0. Akuntansi sengaja di Fase 2 karena butuh data transaksi nyata dari Fase 1, tetapi posting engine dan COA sudah disiapkan di Fase 0 agar tidak perlu migrasi.

## Keputusan yang Perlu Diambil

| Topik | Keputusan (20 Nov 2026) |
| --- | --- |
| Database | PostgreSQL |
| Backend | Express.js (TypeScript) + Docker |
| Aplikasi | Web (Vite + React) untuk semua pekerjaan di meja; Flutter Android untuk staf lapangan dan manajer; booking engine tamu terpisah (diperbarui 23 Nov 2026) |
| Model jual | Lisensi per hotel, on-premise, tetap jalan offline |
| POS F&B | Dibangun baru, terpisah dari RMS |
| Channel manager | Fase 3, lewat channel manager pihak ketiga; mode manual tersedia sejak Fase 1 |
| Uji lapangan | Belum ada klien; diganti hotel demo + skenario simulasi |
| Bahasa | Indonesia + English, siap tambah bahasa |
| Nama produk | Kovalen HMS, wordmark "HMS by Kovalen Teknologi" |
| ORM | Prisma |
| Server | Satu server lokal per hotel |
| Model lisensi | Dua opsi: sewa tahunan, atau beli putus + maintenance tahunan |

Masih terbuka:

- [x] Cek ketersediaan merek "Kovalen HMS" di PDKI
- [x] Validasi usulan harga dan spesifikasi server ke 3–5 calon klien
- [x] Harga kedua model lisensi, biaya maintenance (persen dari harga beli) dan harga add-on cloud
- [x] Mitra channel manager
