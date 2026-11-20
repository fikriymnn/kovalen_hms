# Katalog Fitur Kovalen HMS

> Salinan dari dokumen Claude Docs: https://claude.ai/artifact/H3iZtDT4cym1kmpjhfKRWv (tab "Katalog Fitur").

Daftar lengkap fitur per modul, dengan kode untuk dipakai sebagai backlog. Kolom Fase merujuk ke roadmap di [01-rencana-proyek.md](01-rencana-proyek.md) (0 Fondasi, 1 PMS inti, 2 Back office, 3 Distribusi dan outlet, 4 Lanjutan).

## 1. Reservasi

| Kode | Fitur | Keterangan | Fase |
| --- | --- | --- | --- |
| RSV-01 | Reservasi individu | Tamu, tanggal, room type, rate plan, jumlah tamu dewasa/anak, catatan khusus | 1 |
| RSV-02 | Status reservasi | Tentative, Confirmed, Guaranteed, Waitlist, No-show, Cancelled, dengan riwayat perubahan | 1 |
| RSV-03 | Room rack / tape chart | Kalender visual per kamar, drag-and-drop pindah kamar dan tanggal, warna per status | 1 |
| RSV-04 | Availability dan forecast | Ketersediaan per room type per hari, termasuk OOO, allotment dan overbooking limit | 1 |
| RSV-05 | Reservasi grup | Block kamar, rooming list (impor Excel), cut-off date, pick-up tracking, master folio | 1 |
| RSV-06 | Allotment korporat/TA | Kontrak rate, kuota per tanggal, release period, komisi | 3 |
| RSV-07 | Deposit dan guarantee | Deposit wajib per rate plan, link pembayaran online, reminder otomatis | 1 |
| RSV-08 | Kebijakan pembatalan | Aturan per rate plan (gratis s/d H-x, penalti 1 malam/persen), dihitung otomatis | 1 |
| RSV-09 | Konfirmasi otomatis | Email/WhatsApp dalam bahasa tamu, template bisa diedit, lampiran PDF | 1 |
| RSV-10 | Profil tamu terpadu | Satu profil untuk semua reservasi; deteksi duplikat dan merge | 1 |
| RSV-11 | Profil perusahaan dan TA | Kontak, contract rate, credit limit, akun city ledger | 1 |
| RSV-12 | Waitlist dan overbooking | Antrian tamu saat penuh, notifikasi saat kamar tersedia | 3 |
| RSV-13 | Reservasi multi-kamar | Satu booking banyak kamar dengan tamu berbeda, sharer, pembayar terpisah | 1 |
| RSV-14 | Trace dan reminder | Tugas terjadwal per reservasi untuk departemen (misal kue ulang tahun, jemput bandara) | 1 |

## 2. Front Desk dan Layanan Tamu

| Kode | Fitur | Keterangan | Fase |
| --- | --- | --- | --- |
| FD-01 | Check-in | Dari reservasi, walk-in, grup sekaligus; early check-in dengan charge otomatis | 1 |
| FD-02 | Scan identitas | KTP/paspor via kamera atau scanner, OCR isi data, foto tersimpan terenkripsi | 1 |
| FD-03 | Registration card digital | Ditandatangani di tablet, dalam bahasa tamu, tersimpan PDF | 1 |
| FD-04 | Room assignment pintar | Saran kamar dari preferensi, status HK, lantai, koneksi kamar, VIP | 1 |
| FD-05 | Upgrade/downgrade | Gratis atau berbayar, alasan wajib, approval sesuai batas | 1 |
| FD-06 | Room move dan extend | Pindah kamar dengan rate lama/baru, extend dengan cek availability | 1 |
| FD-07 | Check-out | Express check-out, late check-out berbayar, cek minibar sebelum keluar | 1 |
| FD-08 | Daftar arrival/in-house/departure | Filter VIP, grup, belum bayar deposit, permintaan khusus | 1 |
| FD-09 | Pesan dan lokator tamu | Pesan untuk tamu, lokasi tamu (di spa, di kolam), wake-up call | 1 |
| FD-10 | Concierge | Permintaan taksi, tur, tiket, transfer bandara dengan status dan charge | 1 |
| FD-11 | Lost and found | Foto, lokasi temuan, status klaim, kirim ke tamu | 1 |
| FD-12 | Daftar tamu WNA | Data siap untuk pelaporan orang asing ke Imigrasi | 1 |
| FD-13 | Tamu bermasalah | Blacklist dengan alasan, peringatan saat reservasi baru | 1 |
| FD-14 | Kartu kunci kamar | Encode kartu dari layar check-in lewat integrasi door lock | 4 |

## 3. Kasir, Folio dan Night Audit

| Kode | Fitur | Keterangan | Fase |
| --- | --- | --- | --- |
| CSH-01 | Multi-folio | Window A/B/C per tamu; master folio grup dan acara | 1 |
| CSH-02 | Routing instruction | Charge tertentu otomatis ke folio perusahaan (misal kamar + breakfast) | 1 |
| CSH-03 | Posting charge | Manual dari kode transaksi, otomatis dari POS, HK, laundry, minibar | 1 |
| CSH-04 | Pajak dan service otomatis | PBJT dan service charge per kode transaksi, inklusif atau eksklusif | 1 |
| CSH-05 | Metode pembayaran | Tunai, kartu, QRIS, transfer, VA, voucher, city ledger, split payment | 1 |
| CSH-06 | Multi-mata uang | Kurs harian, terima valas, kembalian dalam rupiah, selisih kurs ke GL | 1 |
| CSH-07 | Void, rebate, adjustment | Dengan alasan dan approval; tidak pernah menghapus baris | 1 |
| CSH-08 | Deposit dan refund | Deposit ledger terpisah, dipakai saat check-in, refund dengan approval | 1 |
| CSH-09 | Invoice dan folio | PDF dwibahasa, kirim email, cetak ulang dengan tanda copy | 1 |
| CSH-10 | Shift kasir | Buka/tutup kas, hitung pecahan uang, selisih tercatat, cashier report | 1 |
| CSH-11 | Night audit terpandu | Checklist: no-show, posting room dan pajak, cek saldo, cetak laporan, ganti business date | 1 |
| CSH-12 | Laporan night audit | Manager Flash, Occupancy, ADR, RevPAR, Trial Balance harian, High Balance, Rate Variance | 1 |
| CSH-13 | Kunci business date | Transaksi tanggal lalu hanya lewat adjustment terdokumentasi | 1 |
| CSH-14 | Tagihan tamu langsung ke HP | Link folio online untuk dicek dan dibayar tamu | 4 |

## 4. Rate, Revenue dan Distribusi

| Kode | Fitur | Keterangan | Fase |
| --- | --- | --- | --- |
| REV-01 | Rate plan | BAR, Room Only, Breakfast, Non-refundable, Corporate, Government, Package | 1 |
| REV-02 | Derived rate | Turunan otomatis dari rate induk (misal BAR − 10%) | 1 |
| REV-03 | Musim dan kalender harga | Harga per tanggal, weekday/weekend, event, libur nasional | 1 |
| REV-04 | Restriksi | Min/max stay, closed to arrival/departure, stop sell | 1 |
| REV-05 | Paket | Komponen paket dengan alokasi pendapatan ke departemen (USALI) | 1 |
| REV-06 | Booking engine web | Situs pemesanan langsung hotel, dwibahasa, pembayaran online, promo code | 3 |
| REV-07 | Channel manager | Sinkron availability, rate dan reservasi dengan OTA lewat mitra channel manager | 3 |
| REV-08 | Antrean offline | Perubahan inventori disimpan saat internet putus, dikirim saat online | 3 |
| REV-09 | Pengaman overbooking | Buffer kamar per kanal saat sinkron gagal, peringatan ke FO Manager | 3 |
| REV-10 | Pickup dan pace report | Reservasi baru per hari dibanding periode lalu | 3 |
| REV-11 | Forecast okupansi | Proyeksi 90 hari dari reservasi + histori | 3 |
| REV-12 | Rekomendasi harga | Aturan berbasis okupansi dulu, model AI di fase 4 | 3 |
| REV-13 | Komisi TA/OTA | Hitung komisi per reservasi, masuk AP otomatis | 3 |
| REV-14 | Alokasi kamar per OTA (tanpa channel manager) | Jatah kamar tetap per OTA per tanggal, sisa availability per kanal, peringatan saat jatah hampir habis | 1 |
| REV-15 | Input cepat reservasi OTA | Form khusus per OTA (nomor booking, komisi, prepaid/bayar di hotel), cek duplikat nomor booking | 1 |
| REV-16 | Baca email konfirmasi OTA | Email booking/cancel dari OTA dibaca otomatis jadi draft reservasi untuk dikonfirmasi staf | 3 |

**Apa itu channel manager:** hotel biasanya menjual kamar di banyak OTA sekaligus (Traveloka, Tiket.com, Agoda, Booking.com). Tanpa channel manager, staf harus mengubah stok dan harga di tiap extranet OTA satu per satu; telat sedikit, kamar yang sama terjual dua kali. Channel manager menyinkronkan stok, harga dan reservasi dari satu tempat secara otomatis.

## 5. Housekeeping dan Engineering

| Kode | Fitur | Keterangan | Fase |
| --- | --- | --- | --- |
| HK-01 | Status kamar real-time | VC, VD, OC, OD, Inspected, OOO, OOS; berubah langsung di semua perangkat | 1 |
| HK-02 | Penugasan room attendant | Otomatis per lantai dan kredit kamar, prioritas arrival dan VIP | 1 |
| HK-03 | Checklist dan inspeksi | Checklist per tipe kamar, inspeksi supervisor dengan foto | 1 |
| HK-04 | Discrepancy | Selisih status FO vs HK (skip, sleep-out) dengan alarm ke FO | 1 |
| HK-05 | Minibar | Hitung dari HP, posting ke folio, restock otomatis ke gudang | 1 |
| HK-06 | Laundry tamu | Order, status cuci, posting charge, laundry vendor | 1 |
| HK-07 | Linen dan amenities | Par stock, pemakaian per kamar, permintaan ke gudang | 2 |
| HK-08 | Turndown dan DND | Jadwal turndown, status Do Not Disturb, make-up room request | 1 |
| HK-09 | Produktivitas | Waktu bersih per kamar, kamar per attendant per shift | 2 |
| ENG-01 | Work order | Dari tamu, HK, FO; kategori, prioritas, SLA, foto sebelum-sesudah | 1 |
| ENG-02 | Kamar OOO/OOS | Tanggal mulai-selesai, otomatis keluar dari inventori jual | 1 |
| ENG-03 | Preventive maintenance | Jadwal AC, genset, lift, pompa, kolam; checklist dan histori per aset | 2 |
| ENG-04 | Suku cadang | Ambil dari gudang engineering, biaya per work order | 2 |
| ENG-05 | Log utilitas | Meteran listrik, air, gas harian; biaya per kamar terjual | 2 |

## 6. F&B, Banquet/MICE dan Rekreasi

| Kode | Fitur | Keterangan | Fase |
| --- | --- | --- | --- |
| FNB-01 | POS multi-outlet | Restoran, bar, lobby lounge, pool bar, room service; menu dan harga per outlet | 3 |
| FNB-02 | Meja dan order | Denah meja, split/merge bill, modifier, course, open bill | 3 |
| FNB-03 | Post to room | Cari tamu in-house, cek credit limit, tanda tangan di layar, masuk folio | 3 |
| FNB-04 | KDS dan printer dapur | Order real-time ke dapur/bar lewat LAN, status siap ke pelayan | 3 |
| FNB-05 | Breakfast control | Daftar tamu berhak breakfast dari paket, cek kehadiran per kamar | 1 |
| FNB-06 | Resep dan HPP | Resep per menu, potong stok saat bayar, food cost per outlet | 3 |
| FNB-07 | Room service | Order dari telepon atau guest app, waktu antar, tray pick-up | 3 |
| FNB-08 | Happy hour dan promo | Harga per jam, diskon member, voucher | 3 |
| MICE-01 | Function room diary | Kalender ruang meeting dan ballroom, setup (theatre, classroom, U-shape) | 3 |
| MICE-02 | Banquet Event Order | BEO per acara ke dapur, HK, engineering; revisi bernomor | 3 |
| MICE-03 | Proposal dan kontrak | Paket meeting, harga per pax, deposit, termin pembayaran | 3 |
| MICE-04 | Integrasi kamar grup | Acara terhubung ke block kamar dan master folio yang sama | 3 |
| REC-01 | Spa dan aktivitas | Booking slot terapis/ruang, komisi terapis, post to room | 4 |
| REC-02 | Fasilitas | Kolam, gym, lapangan: akses tamu dan member luar | 4 |

## 7. Back Office Accounting

| Kode | Fitur | Keterangan | Fase |
| --- | --- | --- | --- |
| ACC-01 | Chart of accounts USALI | Template USALI 11th edition, bisa ditambah; akun per departemen | 0 |
| ACC-02 | Posting engine | Aturan kode transaksi → akun debit/kredit, diatur akuntan tanpa coding | 0 |
| ACC-03 | Income audit | Verifikasi pendapatan harian, rekonsiliasi kasir/EDC/QRIS, approve sebelum ke GL | 2 |
| ACC-04 | Jurnal umum | Manual, berulang, penyesuaian, reversing; lampiran bukti | 2 |
| ACC-05 | Guest ledger dan deposit ledger | Saldo tamu in-house dan deposit, cocok dengan GL setiap hari | 1 |
| ACC-06 | AR / City ledger | Transfer folio ke akun perusahaan, invoice, statement, aging 30/60/90+ | 2 |
| ACC-07 | Penagihan otomatis | Reminder email, alokasi pembayaran sebagian, write-off dengan approval | 2 |
| ACC-08 | Accounts payable | Faktur supplier dari GR (three-way match), jadwal bayar, aging hutang | 2 |
| ACC-09 | Pemotongan PPh | PPh 23/4(2) saat bayar supplier, bukti potong, ekspor untuk Coretax | 2 |
| ACC-10 | Kas dan bank | Multi rekening, petty cash per departemen, transfer antar kas | 2 |
| ACC-11 | Rekonsiliasi bank | Impor mutasi CSV, pencocokan otomatis, sisa dicocokkan manual | 2 |
| ACC-12 | Aset tetap | Register, penyusutan otomatis, mutasi lokasi, disposal | 2 |
| ACC-13 | OS&E | Linen, china, glassware, silverware dengan amortisasi | 2 |
| ACC-14 | Pajak daerah dan PPN | Laporan PBJT bulanan per Pemda, PPN untuk pendapatan non-hotel | 2 |
| ACC-15 | Tutup buku | Checklist bulanan, kunci periode, buka kembali dengan approval | 2 |
| ACC-16 | Laporan keuangan | Neraca, Laba Rugi USALI per departemen, Arus Kas, Trial Balance | 2 |
| ACC-17 | Budget dan forecast | Budget tahunan per akun dan departemen, Budget vs Actual | 2 |
| ACC-18 | Konsolidasi grup | Laporan gabungan beberapa properti, eliminasi antar properti | 4 |
| ACC-19 | Multi-mata uang | Akun valas, revaluasi kurs akhir bulan | 2 |

## 8. Purchasing dan Inventory

| Kode | Fitur | Keterangan | Fase |
| --- | --- | --- | --- |
| PUR-01 | Purchase request | Dari departemen, approval berjenjang sesuai nilai | 2 |
| PUR-02 | Perbandingan harga | Tiga penawaran supplier, pilih dengan alasan | 2 |
| PUR-03 | Purchase order | Dari PR, kirim PDF/email ke supplier, status parsial | 2 |
| PUR-04 | Goods receipt | Terima parsial, cek kualitas, selisih tercatat, masuk stok dan AP | 2 |
| PUR-05 | Master supplier | Kontak, NPWP, termin, rating kinerja | 2 |
| INV-01 | Multi-gudang | Main store, F&B, HK, engineering, minibar per lantai | 2 |
| INV-02 | Store requisition | Permintaan departemen, issue sebagai biaya departemen | 2 |
| INV-03 | Valuasi stok | Rata-rata tertimbang, kartu stok per item | 2 |
| INV-04 | Par stock dan reorder | Batas minimum, saran PR otomatis | 2 |
| INV-05 | Stock opname | Hitung lewat HP, selisih jadi jurnal | 2 |
| INV-06 | Kedaluwarsa dan batch | Untuk bahan makanan dan amenities | 3 |

## 9. HR dan Payroll

| Kode | Fitur | Keterangan | Fase |
| --- | --- | --- | --- |
| HR-01 | Data karyawan | Profil, kontrak, jabatan, departemen, dokumen | 4 |
| HR-02 | Roster dan shift | Jadwal per departemen, tukar shift dengan approval | 4 |
| HR-03 | Absensi | GPS di area hotel + selfie, atau kiosk PIN di LAN | 4 |
| HR-04 | Cuti dan lembur | Pengajuan dari HP, saldo cuti, approval atasan | 4 |
| HR-05 | Payroll | Gaji, tunjangan, potongan, PPh 21 TER, BPJS Kesehatan dan Ketenagakerjaan | 4 |
| HR-06 | Distribusi service charge | Pembagian per poin/hari kerja dari service charge bulanan | 4 |
| HR-07 | Slip gaji digital | Dwibahasa, di aplikasi karyawan | 4 |
| HR-08 | Jurnal payroll | Biaya gaji otomatis ke GL per departemen | 4 |

## 10. CRM, Pengalaman Tamu dan Laporan

| Kode | Fitur | Keterangan | Fase |
| --- | --- | --- | --- |
| CRM-01 | Riwayat dan preferensi tamu | Kamar favorit, alergi makanan yang diizinkan tamu dicatat, bantal, koran | 1 |
| CRM-02 | VIP dan loyalty | Level VIP, poin per malam/belanja, tukar poin | 4 |
| CRM-03 | Kampanye | Segmentasi, email/WhatsApp ke tamu yang setuju menerima promosi | 4 |
| CRM-04 | Survei pasca menginap | Survei otomatis setelah check-out, skor per departemen | 4 |
| GX-01 | Web check-in | Isi data dan upload identitas sebelum datang | 4 |
| GX-02 | Guest app / web | Info hotel, pesan room service, request HK, chat dengan FO | 4 |
| GX-03 | Digital key | Kunci kamar di HP lewat vendor door lock yang mendukung | 4 |
| RPT-01 | Dashboard owner | Okupansi, ADR, RevPAR, TRevPAR, GOPPAR, kas, piutang | 1 |
| RPT-02 | Laporan FO standar | Arrival, departure, in-house, no-show, cancellation, VIP, market segment, source | 1 |
| RPT-03 | Statistik pasar | Segmen pasar, sumber bisnis, negara asal tamu, lama menginap | 1 |
| RPT-04 | Laporan terjadwal | Kirim PDF/Excel otomatis ke email owner setiap pagi | 3 |
| RPT-05 | Report builder | Pilih kolom, filter, simpan sebagai template | 4 |

## 11. Platform dan Sistem

| Kode | Fitur | Keterangan | Fase |
| --- | --- | --- | --- |
| SYS-01 | User dan role dinamis | Izin per fitur (create/read/update/delete/approve), batas per departemen | 0 |
| SYS-02 | Approval engine | Batas nilai per role (void, diskon, PO), approval dari HP | 0 |
| SYS-03 | Audit log | Siapa, kapan, perangkat, nilai sebelum-sesudah untuk semua aksi sensitif | 0 |
| SYS-04 | Notifikasi real-time | Socket.IO di LAN ke Windows dan Android; FCM saat di luar hotel | 0 |
| SYS-05 | Bahasa | Indonesia + English untuk UI, dokumen tamu dan laporan; bahasa baru lewat file terjemahan | 0 |
| SYS-06 | Offline-first | Server lokal tetap jalan tanpa internet; antrean sinkron ke cloud | 0 |
| SYS-07 | Backup | Otomatis harian ke disk kedua + cloud terenkripsi; tes restore bulanan | 0 |
| SYS-08 | Lisensi | File lisensi bertanda tangan, cek offline + heartbeat online, status bertahap: aktif, peringatan, tenggang, terbatas, baca-saja | 0 |
| SYS-09 | Update | Update aplikasi dan server dari Cloud Hub atau paket offline, dengan rollback | 0 |
| SYS-10 | Keamanan | Password kuat, 2FA untuk manajer, sesi otomatis keluar, enkripsi data identitas | 0 |
| SYS-11 | Akses jarak jauh owner | Dashboard dan approval dari luar hotel lewat relay Cloud Hub | 3 |
| SYS-12 | Master data properti | Hotel, gedung, lantai, room type, kamar, fasilitas, pajak daerah | 0 |
| SYS-13 | Printer dan perangkat | Printer thermal LAN/Bluetooth, A4, scanner identitas, laci kas | 1 |
| SYS-14 | Impor data awal | Impor Excel kamar, tamu, rate, saldo awal akuntansi dari sistem lama | 1 |
| SYS-15 | Super Admin Kovalen | Daftar hotel mitra, buat/perpanjang/cabut lisensi, modul aktif, status heartbeat dan versi server, kode aktivasi offline | 0 |

## 12. Tambahan dari Gap Analysis

Fitur di bawah ditambahkan setelah katalog dicocokkan dengan Core Functional Scope (20 Nov 2026); kode melanjutkan nomor modul aslinya.

| Kode | Modul | Fitur | Keterangan | Fase |
| --- | --- | --- | --- | --- |
| CRS-01 | Central Reservation | Reservasi terpusat grup | Satu layar untuk semua hotel grup lewat Cloud Hub, cek availability lintas properti, reservasi diteruskan ke server hotel | 3 |
| CRS-02 | Central Reservation | Profil tamu dan korporat grup | Profil dan kontrak korporat dipakai bersama semua properti grup | 3 |
| HK-10 | Housekeeping | Jadwal pembersihan berkala | Deep cleaning dan general cleaning per kamar/area dengan siklus terjadwal | 2 |
| FNB-09 | F&B | Laba rugi per outlet | Pendapatan, HPP, biaya langsung dan biaya tenaga kerja per outlet | 3 |
| FNB-10 | F&B | Menu engineering | Analisis popularitas vs margin per menu untuk keputusan harga dan menu | 4 |
| INV-07 | Inventory | Transfer antar gudang | Dokumen kirim dan terima, stok dalam perjalanan | 2 |
| INV-08 | Inventory | Penyesuaian stok | Rusak, pecah, kedaluwarsa, spoilage; alasan dan approval wajib | 2 |
| INV-09 | Inventory | Pilihan metode valuasi | FIFO atau rata-rata tertimbang, dipilih per properti | 2 |
| INV-10 | Inventory | Laporan konsumsi | Per departemen, per occupied room (amenities), per cover (F&B) | 2 |
| ACC-20 | Accounting | Cost center dan dimensi analitik | Departemen, outlet, acara di setiap baris jurnal | 0 |
| ACC-21 | Accounting | Transaksi antar perusahaan | Intercompany dan eliminasi otomatis saat konsolidasi | 4 |
| ACC-22 | Revenue Accounting | Pengakuan pendapatan | Pendapatan kamar diakui per malam menginap; deposit dan prepaid OTA sebagai pendapatan diterima di muka; alokasi paket; voucher sebagai liabilitas | 1 |
| ACC-23 | Revenue Accounting | Allowance dan diskon | Allowance sebagai pengurang pendapatan (USALI), aturan diskon dan batas per role | 1 |
| ACC-24 | Accounting | Mesin pajak yang dapat dikonfigurasi | Tarif, dasar pengenaan, urutan service-pajak, pembulatan, tanggal berlaku | 0 |
| HR-09 | HR | Struktur organisasi | Departemen, jabatan, grade, atasan, bagan organisasi | 4 |
| HR-10 | HR | Benefit | Tunjangan, asuransi, uang makan, THR, pinjaman karyawan | 4 |
| HR-11 | HR | Penilaian kinerja | KPI per jabatan, review berkala, riwayat penilaian | 4 |
| HR-12 | HR | Workforce management | Manning guide sesuai okupansi, labor cost per occupied room, headcount vs budget | 4 |
| REV-17 | Revenue Management | Analisis harga kompetitor | Impor dari rate shopper pihak ketiga atau input manual, posisi harga vs compset | 4 |
| REV-18 | Revenue Management | Demand forecasting | Histori per segmen, kurva pickup, kalender event lokal | 4 |
| CRM-05 | CRM | Membership | Keanggotaan berbayar (gym, kolam, club), masa aktif, benefit | 4 |
| CRM-06 | CRM | Complaint management | Catat keluhan, kategori, departemen penanggung jawab, SLA, kompensasi tercatat ke allowance | 1 |
| RPT-06 | BI | Analisis profitabilitas | Per room type, segmen, kanal dan korporat, bersih setelah komisi dan biaya distribusi | 4 |
| RPT-07 | BI | KPI operasional per departemen | FO, HK, F&B, engineering (misal waktu check-in, kamar per attendant, SLA work order) | 3 |
| SYS-16 | Administrasi | Administrasi terpusat grup | Template master data, user dan role grup, didistribusikan ke server tiap hotel lewat Cloud Hub | 3 |
| SYS-17 | Administrasi | Activity log | Login, gagal login, perangkat, IP, ekspor data | 0 |
| SYS-18 | Administrasi | Konfigurasi sistem | Parameter per properti (penomoran dokumen, aturan check-in/out, kebijakan) dengan riwayat perubahan | 0 |

## 13. Standar Internasional dan Penerapannya

| Standar | Penerapan di Kovalen HMS |
| --- | --- |
| USALI 11th edition | Chart of accounts, laporan per departemen, allowance sebagai pengurang pendapatan, statistik operasional standar |
| IFRS (lewat PSAK yang mengadopsinya) | Basis akrual; pengakuan pendapatan sesuai IFRS 15 (per malam menginap, alokasi paket); sewa sesuai IFRS 16; aset tetap dan penyusutan; kebijakan akuntansi dapat dikonfigurasi |
| Regulasi dan pajak lokal | Mesin pajak dapat dikonfigurasi (ACC-24), PBJT per daerah, PPh, PPN, ekspor Coretax; tarif dan aturan disimpan sebagai master data bertanggal |
| PCI DSS | Nomor kartu dan CVV tidak pernah disimpan; tokenisasi lewat payment gateway; EDC terpisah dari sistem; nomor kartu selalu disamarkan |
| OWASP | OWASP ASVS Level 2 sebagai checklist rilis, Top 10 di code review; validasi input (Zod), query lewat Prisma, rate limiting, security headers, manajemen secret, pemindaian dependency dan SAST di CI, pentest sebelum rilis besar |
| Privacy by design (UU PDP) | Data minimal, persetujuan tamu, masa simpan dan hapus otomatis, hak akses/koreksi/hapus, enkripsi nomor identitas, data pribadi disamarkan per role, log akses data pribadi, penilaian dampak (DPIA) |

Untuk mematuhi PCI DSS, pembayaran kartu dirancang agar sistem tidak pernah menyimpan atau memproses data kartu, sehingga cakupan audit hotel tetap kecil.

## 14. Pembeda: di Atas Standar

PMS internasional umumnya kuat di front office tapi lemah di akuntansi lokal, atau sebaliknya; inilah yang membuat Kovalen HMS unggul untuk hotel Indonesia.

| Kode | Pembeda | Kenapa penting | Fase |
| --- | --- | --- | --- |
| X-01 | Tetap jalan tanpa internet | Banyak PMS cloud berhenti total saat internet putus; di sini check-in, kasir, POS dan night audit tetap jalan | 0 |
| X-02 | Front office dan akuntansi satu sistem | Hotel tidak perlu membeli software akuntansi terpisah dan input ulang | 2 |
| X-03 | Pajak dan regulasi Indonesia bawaan | PBJT per daerah, PPh, BPJS, laporan WNA, UU PDP sudah ada sejak awal | 2 |
| X-04 | Night audit satu tombol | Semua cek otomatis, laporan langsung terkirim ke owner | 1 |
| X-05 | Rekonsiliasi pembayaran otomatis | QRIS, VA, EDC dan payment gateway dicocokkan otomatis dengan folio | 2 |
| X-06 | Asisten AI | Ringkasan harian, deteksi anomali (void tidak wajar, selisih kas), jawaban pertanyaan laporan dalam bahasa biasa | 4 |
| X-07 | Approval dari HP | Owner dan manajer menyetujui void, diskon, PO dari mana saja | 3 |
| X-08 | WhatsApp sebagai kanal utama | Konfirmasi, pengingat, folio dan survei lewat WhatsApp, kanal yang dipakai tamu Indonesia | 1 |
| X-09 | Harga lisensi sekali beli | Tanpa biaya bulanan per kamar seperti PMS cloud; cocok untuk hotel yang tidak mau langganan | 0 |
| X-10 | Desain modern dan cepat | Aplikasi native Windows/Android, kerja dengan keyboard untuk FO, layar sentuh untuk HK dan POS | 1 |
