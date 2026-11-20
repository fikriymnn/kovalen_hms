import { v7 as uuidv7 } from 'uuid';

/** UUID v7: unik global dan urut waktu (index B-tree tetap rapat). Dipakai untuk semua primary key. */
export function newId(): string {
  return uuidv7();
}
