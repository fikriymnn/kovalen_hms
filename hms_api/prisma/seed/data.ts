import type { AccountType, DepartmentCategory, NormalBalance } from '../../src/generated/prisma/client.js';
import { ALL, CRU, CRUD, FEATURES, READ, type PermissionGrant } from '../../src/core/auth/permissions.js';

type I18n = { id: string; en: string };

// ─── Departemen USALI ───────────────────────────────────────
export const DEPARTMENTS: { code: string; name: I18n; category: DepartmentCategory }[] = [
  { code: 'ROOMS', name: { id: 'Kamar', en: 'Rooms' }, category: 'OPERATED' },
  { code: 'FNB', name: { id: 'Makanan & Minuman', en: 'Food & Beverage' }, category: 'OPERATED' },
  { code: 'OOD', name: { id: 'Departemen Operasional Lain', en: 'Other Operated Departments' }, category: 'OPERATED' },
  { code: 'MISC', name: { id: 'Pendapatan Lain-lain', en: 'Miscellaneous Income' }, category: 'OPERATED' },
  { code: 'AG', name: { id: 'Administrasi & Umum', en: 'Administrative & General' }, category: 'UNDISTRIBUTED' },
  { code: 'IT', name: { id: 'Informasi & Telekomunikasi', en: 'Information & Telecommunication Systems' }, category: 'UNDISTRIBUTED' },
  { code: 'SM', name: { id: 'Penjualan & Pemasaran', en: 'Sales & Marketing' }, category: 'UNDISTRIBUTED' },
  { code: 'POM', name: { id: 'Pemeliharaan Properti', en: 'Property Operation & Maintenance' }, category: 'UNDISTRIBUTED' },
  { code: 'UTIL', name: { id: 'Utilitas', en: 'Utilities' }, category: 'UNDISTRIBUTED' },
  { code: 'FIXED', name: { id: 'Biaya Tetap', en: 'Fixed Charges' }, category: 'FIXED_CHARGES' },
];

// ─── Chart of Accounts (template USALI ringkas, draf untuk direview akuntan) ───
type AccountSeed = {
  code: string;
  name: I18n;
  type: AccountType;
  normal: NormalBalance;
  section?: string;
  dept?: string;
};

const a = (code: string, id: string, en: string, type: AccountType, normal: NormalBalance, section?: string, dept?: string): AccountSeed => ({
  code,
  name: { id, en },
  type,
  normal,
  ...(section ? { section } : {}),
  ...(dept ? { dept } : {}),
});

/**
 * Akun header (grup, tidak bisa diposting). Akun detail otomatis menjadi anak header
 * dengan kode awalan terpanjang: 1100 → 11 → 1.
 */
export const HEADER_ACCOUNTS: AccountSeed[] = [
  a('1', 'ASET', 'ASSETS', 'ASSET', 'DEBIT'),
  a('11', 'Kas & Setara Kas', 'Cash & Cash Equivalents', 'ASSET', 'DEBIT', 'CURRENT_ASSETS'),
  a('12', 'Piutang', 'Receivables', 'ASSET', 'DEBIT', 'CURRENT_ASSETS'),
  a('13', 'Persediaan', 'Inventories', 'ASSET', 'DEBIT', 'CURRENT_ASSETS'),
  a('14', 'Aset Lancar Lain', 'Other Current Assets', 'ASSET', 'DEBIT', 'CURRENT_ASSETS'),
  a('15', 'Aset Tetap', 'Property & Equipment', 'ASSET', 'DEBIT', 'FIXED_ASSETS'),
  a('16', 'Aset Lain', 'Other Assets', 'ASSET', 'DEBIT', 'OTHER_ASSETS'),
  a('2', 'LIABILITAS', 'LIABILITIES', 'LIABILITY', 'CREDIT'),
  a('21', 'Utang Usaha & Deposit', 'Payables & Deposits', 'LIABILITY', 'CREDIT', 'CURRENT_LIABILITIES'),
  a('22', 'Utang Pajak & Service', 'Taxes & Service Charge Payable', 'LIABILITY', 'CREDIT', 'CURRENT_LIABILITIES'),
  a('23', 'Akrual', 'Accruals', 'LIABILITY', 'CREDIT', 'CURRENT_LIABILITIES'),
  a('24', 'Liabilitas Jangka Panjang', 'Long-term Liabilities', 'LIABILITY', 'CREDIT', 'LONG_TERM_LIABILITIES'),
  a('3', 'EKUITAS', 'EQUITY', 'EQUITY', 'CREDIT', 'EQUITY'),
  a('4', 'PENDAPATAN', 'REVENUE', 'REVENUE', 'CREDIT'),
  a('41', 'Pendapatan Kamar', 'Rooms Revenue', 'REVENUE', 'CREDIT', 'ROOMS', 'ROOMS'),
  a('42', 'Pendapatan Makanan & Minuman', 'Food & Beverage Revenue', 'REVENUE', 'CREDIT', 'FNB', 'FNB'),
  a('43', 'Pendapatan Departemen Lain', 'Other Operated Departments Revenue', 'REVENUE', 'CREDIT', 'OOD', 'OOD'),
  a('44', 'Pendapatan Lain-lain', 'Miscellaneous Income', 'REVENUE', 'CREDIT', 'MISC', 'MISC'),
  a('5', 'HARGA POKOK PENJUALAN', 'COST OF SALES', 'COST_OF_SALES', 'DEBIT'),
  a('6', 'BIAYA TENAGA KERJA', 'LABOR COSTS', 'EXPENSE', 'DEBIT', 'LABOR'),
  a('7', 'BIAYA DEPARTEMEN OPERASIONAL', 'OPERATED DEPARTMENT EXPENSES', 'EXPENSE', 'DEBIT'),
  a('8', 'BIAYA UNDISTRIBUTED', 'UNDISTRIBUTED OPERATING EXPENSES', 'EXPENSE', 'DEBIT'),
  a('9', 'BIAYA TETAP & NON-OPERASIONAL', 'FIXED CHARGES & NON-OPERATING', 'EXPENSE', 'DEBIT'),
];

/** Kode header induk: awalan terpanjang yang ada di HEADER_ACCOUNTS. */
export function parentCodeOf(code: string): string | null {
  for (let len = code.length - 1; len >= 1; len--) {
    const prefix = code.slice(0, len);
    if (HEADER_ACCOUNTS.some((h) => h.code === prefix)) return prefix;
  }
  return null;
}

export const ACCOUNTS: AccountSeed[] = [
  // 1xxx Aset
  a('1100', 'Kas Front Office', 'Cash - Front Office', 'ASSET', 'DEBIT', 'CURRENT_ASSETS'),
  a('1110', 'Kas Kecil', 'Petty Cash', 'ASSET', 'DEBIT', 'CURRENT_ASSETS'),
  a('1120', 'Bank Operasional', 'Operating Bank Account', 'ASSET', 'DEBIT', 'CURRENT_ASSETS'),
  a('1130', 'Kliring Kartu Kredit/Debit', 'Card Clearing', 'ASSET', 'DEBIT', 'CURRENT_ASSETS'),
  a('1140', 'Kliring QRIS & Payment Gateway', 'QRIS & Payment Gateway Clearing', 'ASSET', 'DEBIT', 'CURRENT_ASSETS'),
  a('1200', 'Guest Ledger (Piutang Tamu In-House)', 'Guest Ledger', 'ASSET', 'DEBIT', 'CURRENT_ASSETS'),
  a('1210', 'City Ledger (Piutang Usaha)', 'City Ledger', 'ASSET', 'DEBIT', 'CURRENT_ASSETS'),
  a('1220', 'Cadangan Kerugian Piutang', 'Allowance for Doubtful Accounts', 'ASSET', 'CREDIT', 'CURRENT_ASSETS'),
  a('1300', 'Persediaan Makanan & Minuman', 'Food & Beverage Inventory', 'ASSET', 'DEBIT', 'CURRENT_ASSETS'),
  a('1310', 'Persediaan Umum', 'General Store Inventory', 'ASSET', 'DEBIT', 'CURRENT_ASSETS'),
  a('1400', 'Biaya Dibayar di Muka', 'Prepaid Expenses', 'ASSET', 'DEBIT', 'CURRENT_ASSETS'),
  a('1500', 'Bangunan', 'Buildings', 'ASSET', 'DEBIT', 'FIXED_ASSETS'),
  a('1510', 'Perabot, Peralatan & Perlengkapan (FF&E)', 'Furniture, Fixtures & Equipment', 'ASSET', 'DEBIT', 'FIXED_ASSETS'),
  a('1520', 'Kendaraan', 'Vehicles', 'ASSET', 'DEBIT', 'FIXED_ASSETS'),
  a('1590', 'Akumulasi Penyusutan', 'Accumulated Depreciation', 'ASSET', 'CREDIT', 'FIXED_ASSETS'),
  a('1600', 'Operating Supplies & Equipment (OS&E)', 'Operating Supplies & Equipment', 'ASSET', 'DEBIT', 'OTHER_ASSETS'),
  // 2xxx Liabilitas
  a('2100', 'Utang Usaha', 'Accounts Payable', 'LIABILITY', 'CREDIT', 'CURRENT_LIABILITIES'),
  a('2110', 'Deposit Tamu', 'Advance Deposits', 'LIABILITY', 'CREDIT', 'CURRENT_LIABILITIES'),
  a('2120', 'Pendapatan Diterima di Muka', 'Deferred Revenue', 'LIABILITY', 'CREDIT', 'CURRENT_LIABILITIES'),
  a('2200', 'Utang PBJT', 'PBJT Payable', 'LIABILITY', 'CREDIT', 'CURRENT_LIABILITIES'),
  a('2210', 'Utang PPN Keluaran', 'VAT Payable', 'LIABILITY', 'CREDIT', 'CURRENT_LIABILITIES'),
  a('2220', 'Utang PPh 21', 'Income Tax Art. 21 Payable', 'LIABILITY', 'CREDIT', 'CURRENT_LIABILITIES'),
  a('2230', 'Utang PPh 23', 'Income Tax Art. 23 Payable', 'LIABILITY', 'CREDIT', 'CURRENT_LIABILITIES'),
  a('2240', 'Utang Service Charge Karyawan', 'Service Charge Payable', 'LIABILITY', 'CREDIT', 'CURRENT_LIABILITIES'),
  a('2300', 'Biaya Masih Harus Dibayar', 'Accrued Expenses', 'LIABILITY', 'CREDIT', 'CURRENT_LIABILITIES'),
  a('2400', 'Utang Bank', 'Bank Loans', 'LIABILITY', 'CREDIT', 'LONG_TERM_LIABILITIES'),
  // 3xxx Ekuitas
  a('3100', 'Modal Disetor', 'Paid-in Capital', 'EQUITY', 'CREDIT', 'EQUITY'),
  a('3200', 'Laba Ditahan', 'Retained Earnings', 'EQUITY', 'CREDIT', 'EQUITY'),
  a('3300', 'Laba Tahun Berjalan', 'Current Year Earnings', 'EQUITY', 'CREDIT', 'EQUITY'),
  // 4xxx Pendapatan
  a('4100', 'Pendapatan Kamar', 'Room Revenue', 'REVENUE', 'CREDIT', 'ROOMS', 'ROOMS'),
  a('4110', 'Pendapatan No-show & Pembatalan', 'No-show & Cancellation Revenue', 'REVENUE', 'CREDIT', 'ROOMS', 'ROOMS'),
  a('4190', 'Allowance Kamar', 'Rooms Allowances', 'CONTRA_REVENUE', 'DEBIT', 'ROOMS', 'ROOMS'),
  a('4200', 'Pendapatan Makanan', 'Food Revenue', 'REVENUE', 'CREDIT', 'FNB', 'FNB'),
  a('4210', 'Pendapatan Minuman', 'Beverage Revenue', 'REVENUE', 'CREDIT', 'FNB', 'FNB'),
  a('4220', 'Pendapatan Banquet & Ruang Meeting', 'Banquet & Meeting Room Revenue', 'REVENUE', 'CREDIT', 'FNB', 'FNB'),
  a('4290', 'Allowance F&B', 'F&B Allowances', 'CONTRA_REVENUE', 'DEBIT', 'FNB', 'FNB'),
  a('4300', 'Pendapatan Laundry Tamu', 'Guest Laundry Revenue', 'REVENUE', 'CREDIT', 'OOD', 'OOD'),
  a('4310', 'Pendapatan Spa', 'Spa Revenue', 'REVENUE', 'CREDIT', 'OOD', 'OOD'),
  a('4320', 'Pendapatan Transportasi', 'Transportation Revenue', 'REVENUE', 'CREDIT', 'OOD', 'OOD'),
  a('4400', 'Pendapatan Lain-lain', 'Miscellaneous Income', 'REVENUE', 'CREDIT', 'MISC', 'MISC'),
  // 5xxx Harga pokok
  a('5200', 'HPP Makanan', 'Cost of Food Sales', 'COST_OF_SALES', 'DEBIT', 'FNB', 'FNB'),
  a('5210', 'HPP Minuman', 'Cost of Beverage Sales', 'COST_OF_SALES', 'DEBIT', 'FNB', 'FNB'),
  // 6xxx Biaya tenaga kerja (departemen diisi di baris jurnal)
  a('6100', 'Gaji & Upah', 'Salaries & Wages', 'EXPENSE', 'DEBIT', 'LABOR'),
  a('6110', 'Tunjangan & BPJS', 'Employee Benefits', 'EXPENSE', 'DEBIT', 'LABOR'),
  // 7xxx Biaya departemen operasional
  a('7100', 'Amenities & Perlengkapan Tamu', 'Guest Supplies', 'EXPENSE', 'DEBIT', 'ROOMS', 'ROOMS'),
  a('7110', 'Komisi Travel Agent & OTA', 'Commissions', 'EXPENSE', 'DEBIT', 'ROOMS', 'ROOMS'),
  a('7120', 'Laundry & Linen', 'Laundry & Linen', 'EXPENSE', 'DEBIT', 'ROOMS', 'ROOMS'),
  a('7200', 'Perlengkapan Operasional F&B', 'F&B Operating Supplies', 'EXPENSE', 'DEBIT', 'FNB', 'FNB'),
  // 8xxx Undistributed
  a('8100', 'Biaya Administrasi & Umum', 'Administrative & General Expenses', 'EXPENSE', 'DEBIT', 'A_AND_G', 'AG'),
  a('8110', 'Biaya Kartu Kredit & Payment Gateway', 'Credit Card & Payment Fees', 'EXPENSE', 'DEBIT', 'A_AND_G', 'AG'),
  a('8200', 'Biaya Penjualan & Pemasaran', 'Sales & Marketing Expenses', 'EXPENSE', 'DEBIT', 'S_AND_M', 'SM'),
  a('8300', 'Biaya Pemeliharaan Properti', 'Property Operation & Maintenance', 'EXPENSE', 'DEBIT', 'POM', 'POM'),
  a('8400', 'Listrik', 'Electricity', 'EXPENSE', 'DEBIT', 'UTILITIES', 'UTIL'),
  a('8410', 'Air', 'Water', 'EXPENSE', 'DEBIT', 'UTILITIES', 'UTIL'),
  a('8420', 'Gas & BBM', 'Gas & Fuel', 'EXPENSE', 'DEBIT', 'UTILITIES', 'UTIL'),
  a('8500', 'Biaya IT & Telekomunikasi', 'Information & Telecommunication', 'EXPENSE', 'DEBIT', 'IT', 'IT'),
  // 9xxx Biaya tetap dan non-operasional
  a('9100', 'Sewa', 'Rent', 'EXPENSE', 'DEBIT', 'FIXED_CHARGES', 'FIXED'),
  a('9200', 'Asuransi Properti', 'Property Insurance', 'EXPENSE', 'DEBIT', 'FIXED_CHARGES', 'FIXED'),
  a('9300', 'Pajak Bumi & Bangunan', 'Property Taxes', 'EXPENSE', 'DEBIT', 'FIXED_CHARGES', 'FIXED'),
  a('9400', 'Beban Penyusutan', 'Depreciation Expense', 'EXPENSE', 'DEBIT', 'FIXED_CHARGES', 'FIXED'),
  a('9500', 'Beban Bunga', 'Interest Expense', 'EXPENSE', 'DEBIT', 'NON_OPERATING'),
  a('9900', 'Selisih Kurs', 'Foreign Exchange Gain/Loss', 'EXPENSE', 'DEBIT', 'NON_OPERATING'),
];

// ─── Pajak (default; tiap hotel bisa mengubah) ─────────────
export const TAX_TYPES = [
  { code: 'SERVICE', name: { id: 'Service Charge', en: 'Service Charge' }, sequence: 1, rate: '0.100000', base: 'NET' as const },
  { code: 'PBJT', name: { id: 'PBJT (Pajak Hotel & Restoran)', en: 'Regional Hotel & Restaurant Tax' }, sequence: 2, rate: '0.100000', base: 'NET_PLUS_PREVIOUS' as const },
  { code: 'PPN', name: { id: 'PPN', en: 'VAT' }, sequence: 3, rate: '0.110000', base: 'NET' as const },
];

// ─── Kode transaksi + aturan posting ────────────────────────
// component: BASE atau kode pajak; [akun debit, akun kredit]
type TrxSeed = {
  code: string;
  name: I18n;
  group: 'ROOM' | 'FNB' | 'OTHER_REVENUE' | 'ALLOWANCE' | 'PAYMENT' | 'DEPOSIT' | 'TRANSFER' | 'AR_PAYMENT' | 'AR_ADJUSTMENT';
  isCash?: boolean;
  /** Pembayaran yang memindahkan saldo folio ke city ledger */
  arTransfer?: boolean;
  dept?: string;
  taxes: string[];
  rules: Record<string, [string, string]>;
};

const GL = '1200'; // guest ledger
const chargeRules = (revenue: string) => ({ BASE: [GL, revenue], SERVICE: [GL, '2240'], PBJT: [GL, '2200'] }) as Record<string, [string, string]>;

export const TRANSACTION_CODES: TrxSeed[] = [
  { code: 'RM', name: { id: 'Room Charge', en: 'Room Charge' }, group: 'ROOM', dept: 'ROOMS', taxes: ['SERVICE', 'PBJT'], rules: chargeRules('4100') },
  { code: 'RMNS', name: { id: 'No-show / Pembatalan', en: 'No-show / Cancellation' }, group: 'ROOM', dept: 'ROOMS', taxes: ['SERVICE', 'PBJT'], rules: chargeRules('4110') },
  { code: 'FBF', name: { id: 'Makanan', en: 'Food' }, group: 'FNB', dept: 'FNB', taxes: ['SERVICE', 'PBJT'], rules: chargeRules('4200') },
  { code: 'FBB', name: { id: 'Minuman', en: 'Beverage' }, group: 'FNB', dept: 'FNB', taxes: ['SERVICE', 'PBJT'], rules: chargeRules('4210') },
  { code: 'MTG', name: { id: 'Sewa Ruang Meeting', en: 'Meeting Room Rental' }, group: 'FNB', dept: 'FNB', taxes: ['SERVICE', 'PBJT'], rules: chargeRules('4220') },
  { code: 'LDY', name: { id: 'Laundry Tamu', en: 'Guest Laundry' }, group: 'OTHER_REVENUE', dept: 'OOD', taxes: ['SERVICE', 'PBJT'], rules: chargeRules('4300') },
  { code: 'TRP', name: { id: 'Transportasi', en: 'Transportation' }, group: 'OTHER_REVENUE', dept: 'OOD', taxes: [], rules: { BASE: [GL, '4320'] } },
  { code: 'RENT', name: { id: 'Sewa Ruang Usaha (PPN)', en: 'Commercial Space Rental (VAT)' }, group: 'OTHER_REVENUE', dept: 'MISC', taxes: ['PPN'], rules: { BASE: [GL, '4400'], PPN: [GL, '2210'] } },
  { code: 'ALWRM', name: { id: 'Allowance Kamar', en: 'Room Allowance' }, group: 'ALLOWANCE', dept: 'ROOMS', taxes: [], rules: { BASE: ['4190', GL] } },
  { code: 'CASH', name: { id: 'Pembayaran Tunai', en: 'Cash Payment' }, group: 'PAYMENT', taxes: [], rules: { BASE: ['1100', GL] }, isCash: true },
  { code: 'CARD', name: { id: 'Pembayaran Kartu', en: 'Card Payment' }, group: 'PAYMENT', taxes: [], rules: { BASE: ['1130', GL] } },
  { code: 'QRIS', name: { id: 'Pembayaran QRIS', en: 'QRIS Payment' }, group: 'PAYMENT', taxes: [], rules: { BASE: ['1140', GL] } },
  { code: 'TRF', name: { id: 'Transfer Bank', en: 'Bank Transfer' }, group: 'PAYMENT', taxes: [], rules: { BASE: ['1120', GL] } },
  { code: 'CL', name: { id: 'Transfer ke City Ledger', en: 'Transfer to City Ledger' }, group: 'PAYMENT', taxes: [], rules: { BASE: ['1210', GL] }, arTransfer: true },
  { code: 'DEP', name: { id: 'Deposit Tunai', en: 'Cash Deposit' }, group: 'DEPOSIT', taxes: [], rules: { BASE: ['1100', '2110'] }, isCash: true },
  { code: 'DEPTRF', name: { id: 'Deposit Transfer Bank', en: 'Bank Transfer Deposit' }, group: 'DEPOSIT', taxes: [], rules: { BASE: ['1120', '2110'] } },
  { code: 'DEPCARD', name: { id: 'Deposit Kartu', en: 'Card Deposit' }, group: 'DEPOSIT', taxes: [], rules: { BASE: ['1130', '2110'] } },
  { code: 'DEPQRIS', name: { id: 'Deposit QRIS', en: 'QRIS Deposit' }, group: 'DEPOSIT', taxes: [], rules: { BASE: ['1140', '2110'] } },
  { code: 'DEPAPP', name: { id: 'Deposit dipakai', en: 'Deposit applied' }, group: 'TRANSFER', taxes: [], rules: { BASE: ['2110', GL] } },
  // City ledger: penerimaan pelunasan (Cr City Ledger) dan credit note
  { code: 'ARCASH', name: { id: 'Pelunasan AR Tunai', en: 'AR Cash Receipt' }, group: 'AR_PAYMENT', taxes: [], rules: { BASE: ['1100', '1210'] }, isCash: true },
  { code: 'ARTRF', name: { id: 'Pelunasan AR Transfer Bank', en: 'AR Bank Transfer Receipt' }, group: 'AR_PAYMENT', taxes: [], rules: { BASE: ['1120', '1210'] } },
  { code: 'ARCARD', name: { id: 'Pelunasan AR Kartu', en: 'AR Card Receipt' }, group: 'AR_PAYMENT', taxes: [], rules: { BASE: ['1130', '1210'] } },
  { code: 'ARQRIS', name: { id: 'Pelunasan AR QRIS', en: 'AR QRIS Receipt' }, group: 'AR_PAYMENT', taxes: [], rules: { BASE: ['1140', '1210'] } },
  { code: 'ARADJ', name: { id: 'Credit Note AR', en: 'AR Credit Note' }, group: 'AR_ADJUSTMENT', taxes: [], rules: { BASE: ['4190', '1210'] } },
];

/** Batas nilai approval per role (null = tanpa batas). Role lain tidak bisa void sendiri. */
export const APPROVAL_LIMITS: Record<string, { action: string; maxAmount: string | null }[]> = {
  OWNER: [
    { action: 'folio.void', maxAmount: null },
    { action: 'folio.refund', maxAmount: null },
    { action: 'ar.adjust', maxAmount: null },
    { action: 'ar.creditOverride', maxAmount: null },
  ],
  GM: [
    { action: 'folio.void', maxAmount: null },
    { action: 'folio.refund', maxAmount: null },
    { action: 'ar.adjust', maxAmount: null },
    { action: 'ar.creditOverride', maxAmount: null },
  ],
  FO_MANAGER: [
    { action: 'folio.void', maxAmount: '5000000' },
    { action: 'folio.refund', maxAmount: '5000000' },
    { action: 'ar.creditOverride', maxAmount: '5000000' },
  ],
  ACCOUNTANT: [
    { action: 'ar.adjust', maxAmount: '5000000' },
    { action: 'ar.creditOverride', maxAmount: '5000000' },
  ],
};

// ─── Perusahaan demo (organisasi) + akun city ledger per hotel ──
export const COMPANIES = [
  { code: 'TLKM', name: 'PT Telekomunikasi Nusantara', type: 'CORPORATE' as const, city: 'Bandung', contactName: 'Rina Wulandari', phone: '+62227001234', email: 'travel@telnus.example', creditLimit: '50000000', termDays: 30 },
  { code: 'BJBTOUR', name: 'Bandung Jaya Tour & Travel', type: 'TRAVEL_AGENT' as const, city: 'Bandung', contactName: 'Andi Pratama', phone: '+62227005678', email: 'booking@bjtour.example', creditLimit: '25000000', termDays: 14 },
  { code: 'PEMKOT', name: 'Pemerintah Kota Cimahi', type: 'GOVERNMENT' as const, city: 'Cimahi', contactName: 'Bagian Umum', phone: '+62226654321', email: null, creditLimit: null, termDays: 45 },
];

// ─── Hotel demo ─────────────────────────────────────────────
export const ROOM_TYPES_HDK01 = [
  { code: 'STD', name: { id: 'Standar', en: 'Standard' }, maxAdults: 2, maxChildren: 1 },
  { code: 'SUP', name: { id: 'Superior', en: 'Superior' }, maxAdults: 2, maxChildren: 1 },
  { code: 'DLX', name: { id: 'Deluks', en: 'Deluxe' }, maxAdults: 3, maxChildren: 1 },
  { code: 'STE', name: { id: 'Suite', en: 'Suite' }, maxAdults: 4, maxChildren: 2 },
];

/** [lantai, nomor awal, nomor akhir, room type] */
export const ROOMS_HDK01: [number, number, number, string][] = [
  [1, 101, 110, 'STD'],
  [2, 201, 210, 'STD'],
  [3, 301, 312, 'SUP'],
  [4, 401, 406, 'DLX'],
  [4, 407, 408, 'STE'],
];

// ─── Rate plan demo ─────────────────────────────────────────
/** Harga publish per malam, sebelum service & pajak (setting finance.roomRateIncludesTaxAndService = false) */
export const BASE_PRICES: Record<string, { weekday: number; weekend: number }> = {
  STD: { weekday: 650_000, weekend: 750_000 },
  SUP: { weekday: 850_000, weekend: 950_000 },
  DLX: { weekday: 1_200_000, weekend: 1_350_000 },
  STE: { weekday: 2_500_000, weekend: 2_800_000 },
};

export const RATE_PLANS = [
  {
    code: 'BAR',
    name: { id: 'Best Available Rate (Room Only)', en: 'Best Available Rate (Room Only)' },
    includesBreakfast: false,
    freeCancelDays: 1,
    cancelPenalty: 'FIRST_NIGHT' as const,
    deposit: 'NONE' as const,
    price: (amount: number) => amount,
  },
  {
    code: 'BB',
    name: { id: 'Kamar + Sarapan', en: 'Bed & Breakfast' },
    includesBreakfast: true,
    freeCancelDays: 1,
    cancelPenalty: 'FIRST_NIGHT' as const,
    deposit: 'NONE' as const,
    price: (amount: number) => amount + 150_000,
  },
  {
    code: 'NRF',
    name: { id: 'Non-Refundable (Hemat 10%)', en: 'Non-Refundable (Save 10%)' },
    includesBreakfast: false,
    freeCancelDays: null,
    cancelPenalty: 'FULL' as const,
    noShowPenalty: 'FULL' as const,
    deposit: 'FULL' as const,
    price: (amount: number) => Math.round((amount * 0.9) / 1000) * 1000,
  },
  {
    code: 'CORP',
    name: { id: 'Rate Korporat (Kontrak)', en: 'Corporate Rate (Contract)' },
    includesBreakfast: true,
    freeCancelDays: 1,
    cancelPenalty: 'FIRST_NIGHT' as const,
    deposit: 'NONE' as const,
    restricted: true,
    price: (amount: number) => Math.round((amount * 0.85) / 1000) * 1000,
  },
];

/** Perusahaan yang punya kontrak rate plan restricted di semua hotel demo */
export const CONTRACTS: { company: string; ratePlan: string }[] = [{ company: 'TLKM', ratePlan: 'CORP' }];

export const ROOM_TYPES_HDK02 = ROOM_TYPES_HDK01.slice(0, 2);
export const ROOMS_HDK02: [number, number, number, string][] = [
  [1, 101, 108, 'STD'],
  [1, 109, 110, 'SUP'],
];

// ─── Role default ───────────────────────────────────────────
const everything: PermissionGrant = Object.fromEntries(FEATURES.map((f) => [f, ALL]));

const masterRead: PermissionGrant = { property: READ, building: READ, floor: READ, room_type: READ, room: READ, department: READ };

export const ROLES: { code: string; name: I18n; level: number; grants: PermissionGrant }[] = [
  { code: 'OWNER', name: { id: 'Pemilik', en: 'Owner' }, level: 1, grants: everything },
  {
    code: 'GM',
    name: { id: 'General Manager', en: 'General Manager' },
    level: 2,
    grants: { ...everything, organization: READ, license: READ, role: CRU },
  },
  {
    code: 'FO_MANAGER',
    name: { id: 'Front Office Manager', en: 'Front Office Manager' },
    level: 10,
    grants: { ...masterRead, room: ['read', 'update', 'approve'], user: READ, audit_log: READ, business_date: READ, setting: READ, transaction_code: READ, tax: READ, guest: CRUD, rate_plan: CRU, reservation: ALL, stay: CRU, folio: [...CRU, 'approve'], cashier_shift: [...CRU, 'approve'], company: CRU, group: [...CRU, 'approve'], city_ledger: READ, night_audit: ['create', 'read'], housekeeping: CRU },
  },
  { code: 'RECEPTIONIST', name: { id: 'Resepsionis', en: 'Receptionist' }, level: 20, grants: { ...masterRead, business_date: READ, transaction_code: READ, guest: CRU, rate_plan: READ, reservation: CRU, stay: CRU, folio: CRU, cashier_shift: CRU, company: READ, group: READ, city_ledger: READ, housekeeping: ['read', 'update'] } },
  {
    code: 'NIGHT_AUDITOR',
    name: { id: 'Night Auditor', en: 'Night Auditor' },
    level: 20,
    grants: { ...masterRead, business_date: ['read', 'update'], journal: READ, audit_log: READ, transaction_code: READ, tax: READ, guest: READ, rate_plan: READ, reservation: READ, stay: READ, folio: CRU, cashier_shift: ['read', 'approve'], company: READ, group: READ, city_ledger: READ, night_audit: ['create', 'read'], housekeeping: READ },
  },
  { code: 'EXEC_HOUSEKEEPER', name: { id: 'Executive Housekeeper', en: 'Executive Housekeeper' }, level: 10, grants: { ...masterRead, room: ['read', 'update', 'approve'], reservation: READ, stay: READ, housekeeping: ALL } },
  { code: 'ROOM_ATTENDANT', name: { id: 'Room Attendant', en: 'Room Attendant' }, level: 30, grants: { floor: READ, room: ['read', 'update'], housekeeping: ['read', 'update'] } },
  { code: 'ENGINEER', name: { id: 'Teknisi', en: 'Engineer' }, level: 30, grants: { floor: READ, room: READ, housekeeping: ['create', 'read'] } },
  { code: 'FNB_MANAGER', name: { id: 'F&B Manager', en: 'F&B Manager' }, level: 10, grants: { property: READ, department: READ, transaction_code: READ, tax: READ } },
  { code: 'OUTLET_CASHIER', name: { id: 'Kasir Outlet', en: 'Outlet Cashier' }, level: 30, grants: { property: READ, transaction_code: READ } },
  { code: 'PURCHASING', name: { id: 'Purchasing', en: 'Purchasing' }, level: 20, grants: { property: READ, department: READ, cost_center: READ } },
  { code: 'STOREKEEPER', name: { id: 'Storekeeper', en: 'Storekeeper' }, level: 30, grants: { property: READ, department: READ } },
  {
    code: 'ACCOUNTANT',
    name: { id: 'Akuntan', en: 'Accountant' },
    level: 10,
    grants: {
      property: READ,
      department: CRU,
      cost_center: CRUD,
      fiscal_period: ['read', 'update', 'approve'],
      account: CRU,
      journal: ['create', 'read', 'approve'],
      transaction_code: CRU,
      posting_rule: CRU,
      tax: CRU,
      audit_log: READ,
      business_date: READ,
      guest: READ,
      rate_plan: READ,
      reservation: READ,
      stay: READ,
      folio: READ,
      cashier_shift: ['read', 'approve'],
      company: CRU,
      group: READ,
      city_ledger: [...CRU, 'approve'],
      night_audit: READ,
    },
  },
  {
    code: 'INCOME_AUDITOR',
    name: { id: 'Income Auditor', en: 'Income Auditor' },
    level: 20,
    grants: { property: READ, account: READ, journal: ['create', 'read'], transaction_code: READ, tax: READ, business_date: READ, audit_log: READ, guest: READ, rate_plan: READ, reservation: READ, stay: READ, folio: READ, cashier_shift: ['read', 'approve'], company: READ, group: READ, city_ledger: ['create', 'read'], night_audit: READ },
  },
  { code: 'HR', name: { id: 'HR', en: 'Human Resources' }, level: 10, grants: { property: READ, department: READ, user: CRU, role: READ } },
];

/** Template checklist housekeeping umum (sama dengan data awal migrasi housekeeping) */
export const HK_CHECKLIST: I18n[] = [
  { id: 'Ganti sprei dan sarung bantal', en: 'Change bed linen and pillowcases' },
  { id: 'Bersihkan kamar mandi dan toilet', en: 'Clean bathroom and toilet' },
  { id: 'Ganti handuk', en: 'Replace towels' },
  { id: 'Isi ulang amenities', en: 'Restock amenities' },
  { id: 'Vakum / pel lantai', en: 'Vacuum / mop floor' },
  { id: 'Buang sampah', en: 'Empty bins' },
  { id: 'Cek minibar', en: 'Check minibar' },
  { id: 'Cek lampu, AC dan TV', en: 'Check lights, AC and TV' },
];
