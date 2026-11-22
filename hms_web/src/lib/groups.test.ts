import { describe, expect, it } from 'vitest';
import { autoAllocate } from './ar';
import { parseRoomingList } from './groups';

describe('parseRoomingList', () => {
  it('tempelan Excel dengan baris judul (tab)', () => {
    const rows = parseRoomingList('Nama\tTipe\tTelepon\tDatang\tDewasa\nBudi Santoso\tstd\t0812 3456\t15/12/2026\t2\nSari\tDLX\t\t\t');
    expect(rows).toEqual([
      { line: 1, row: { guestName: 'Budi Santoso', roomTypeCode: 'STD', phone: '0812 3456', arrivalDate: '2026-12-15', adults: 2 }, errors: [] },
      { line: 2, row: { guestName: 'Sari', roomTypeCode: 'DLX' }, errors: [] },
    ]);
  });

  it('CSV tanpa judul memakai urutan default; kutip dan titik koma', () => {
    expect(parseRoomingList('"Santoso, Budi",STD,081234')[0]!.row).toEqual({ guestName: 'Santoso, Budi', roomTypeCode: 'STD', phone: '081234' });
    expect(parseRoomingList('nama;tipe\nAni;SUP')[0]!.row).toEqual({ guestName: 'Ani', roomTypeCode: 'SUP' });
  });

  it('menandai kolom wajib kosong dan nilai tidak valid', () => {
    const [r] = parseRoomingList('Nama,Tipe,Dewasa,Datang\n,STD,dua,31-31-2026');
    expect(r!.errors.sort()).toEqual(['adults', 'arrivalDate', 'guestName'].sort());
  });
});

describe('autoAllocate', () => {
  it('melunasi invoice jatuh tempo paling awal lebih dulu, tidak melebihi pembayaran', () => {
    const invoices = [
      { id: 'b', dueDate: '2026-12-10', openAmount: '500000.00' },
      { id: 'a', dueDate: '2026-11-10', openAmount: '300000.00' },
      { id: 'c', dueDate: '2026-12-20', openAmount: '100000.00' },
    ];
    expect(autoAllocate(invoices, 650000)).toEqual({ a: '300000.00', b: '350000.00' });
    expect(autoAllocate(invoices, 2000000)).toEqual({ a: '300000.00', b: '500000.00', c: '100000.00' });
  });
});
