export const id = {
  app: { name: 'Kovalen HMS', by: 'HMS by Kovalen Teknologi', tagline: 'Menghubungkan. Mengintegrasikan. Memberdayakan.' },
  common: {
    save: 'Simpan', cancel: 'Batal', reload: 'Muat ulang', close: 'Tutup', loading: 'Memuat…', search: 'Cari',
    all: 'Semua', yes: 'Ya', no: 'Tidak', retry: 'Coba lagi', logout: 'Keluar', none: '—',
  },
  login: {
    title: 'Selamat datang', subtitle: 'Masuk dengan akun yang diberikan manajer Anda.', username: 'Username', password: 'Password',
    submit: 'Masuk', submitting: 'Memeriksa…', capsLock: 'Caps Lock aktif',
    forgot: 'Lupa password? Minta Front Office Manager atau GM untuk reset dari menu User.',
    server: 'Server lokal', license: 'Lisensi',
  },
  changePassword: {
    title: 'Ganti password', subtitle: 'Anda wajib mengganti password sebelum melanjutkan.', current: 'Password sekarang', next: 'Password baru',
    confirm: 'Ulangi password baru', mismatch: 'Password baru tidak sama', rules: 'Minimal 10 karakter, ada huruf dan angka, tidak mengandung username.',
    submit: 'Simpan password',
  },
  selectProperty: { title: 'Pilih hotel', subtitle: '{{org}} · {{count}} hotel yang bisa Anda akses', code: 'Kode', hotel: 'Hotel', role: 'Role Anda', open: 'Buka', hint: 'pilih', hintOpen: 'buka' },
  nav: {
    frontOffice: 'Front office', operations: 'Operasional', backOffice: 'Back office', roomRack: 'Room rack', rooms: 'Master kamar',
    appearance: 'Tampilan', switchHotel: 'Ganti hotel', soon: 'segera',
    dashboard: 'Dashboard', reservations: 'Reservasi', cashier: 'Kasir', housekeeping: 'Housekeeping', nightAudit: 'Night audit', accounting: 'Akuntansi',
  },
  header: { businessDate: 'Business date', searchPlaceholder: 'Cari tamu, kamar, no. reservasi', realtime: 'Realtime', reconnecting: 'Menyambung ulang…', offline: 'Terputus' },
  license: {
    EXPIRING: 'Lisensi berakhir dalam {{days}} hari ({{date}}). Setelah itu ada masa tenggang sebelum sistem menjadi baca saja.',
    GRACE: 'Lisensi sudah berakhir. Masa tenggang berjalan; segera pasang lisensi baru.',
    READ_ONLY: 'Mode baca saja: lisensi tidak aktif ({{status}}). Data tetap bisa dilihat dan diekspor.',
    MAINTENANCE_EXPIRED: 'Masa maintenance berakhir. Sistem tetap berjalan; update dan support berhenti.',
    active: 'Aktif s/d {{date}}', inactive: 'Tidak aktif',
  },
  rack: {
    title: 'Room rack', summary: '{{total}} kamar · {{occ}} terisi', occupancy: 'Okupansi saat ini', ofRooms: '{{n}} dari {{total}} kamar',
    ready: 'Kamar siap dijual', waitingHk: '{{n}} menunggu housekeeping', dirty: 'Kosong kotor', ooo: 'Out of order / service', oooSub: 'tidak dijual',
    floor: 'Lantai {{code}}', noFloor: 'Tanpa lantai', floorSummary: '{{occ}}/{{total}} terisi', empty: 'Tidak ada kamar dengan status ini.',
    noRooms: 'Belum ada kamar. Tambahkan dari Master kamar.', updated: 'Kamar {{number}} diperbarui', added: '{{count}} kamar ditambahkan',
    legend: 'VC kosong bersih · VD kosong kotor · OC/OD terisi bersih/kotor · INS sudah diinspeksi · OOO/OOS tidak dijual',
  },
  hk: {
    VACANT_CLEAN: 'Kosong bersih', VACANT_DIRTY: 'Kosong kotor', OCCUPIED_CLEAN: 'Terisi bersih', OCCUPIED_DIRTY: 'Terisi kotor',
    INSPECTED: 'Sudah diinspeksi', OUT_OF_ORDER: 'Out of order', OUT_OF_SERVICE: 'Out of service',
    filter: { ALL: 'Semua', READY: 'Kosong bersih', DIRTY: 'Kosong kotor', OCC: 'Terisi', OOO: 'Tidak dijual' },
  },
  rooms: {
    title: 'Master kamar', breadcrumb: 'Master data / Kamar', number: 'Nomor', type: 'Tipe', floor: 'Lantai', hk: 'Status HK', notes: 'Catatan', active: 'Aktif',
    searchNumber: 'Cari nomor', allTypes: 'Semua tipe', showInactive: 'Tampilkan nonaktif', count: '{{count}} kamar', edit: 'Ubah kamar {{number}}',
    activeLabel: 'Aktif (dijual)', version: 'Versi {{v}}', saved: 'Kamar {{number}} disimpan', conflict: 'Data sudah diubah pengguna lain. Muat ulang untuk melihat perubahan terbaru, lalu simpan lagi.',
    readOnly: 'Anda hanya punya akses lihat.', inactiveTag: 'nonaktif',
  },
  appearance: {
    title: 'Tema warna', breadcrumb: 'Pengaturan / Tampilan',
    subtitle: 'Berlaku untuk semua pengguna di hotel ini dan langsung terlihat. Warna status kamar, peringatan dan bahaya tidak ikut berubah.',
    preview: 'Pratinjau', apply: 'Terapkan tema', applied: 'Tema {{name}} diterapkan', current: 'Dipakai sekarang', noPermission: 'Hanya pengguna dengan izin ubah pengaturan yang bisa mengganti tema.',
  },
  errors: { generic: 'Terjadi kesalahan. Coba lagi.', network: 'Server tidak bisa dihubungi. Periksa jaringan hotel.' },
};
export type Messages = typeof id;
