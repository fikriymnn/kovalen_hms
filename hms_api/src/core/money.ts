import { z } from 'zod';
import { Prisma } from './db/prisma.js';

export const Decimal = Prisma.Decimal;
export type Decimal = Prisma.Decimal;
export type DecimalValue = string | number | Prisma.Decimal;

export const ZERO = new Decimal(0);

/** Uang di API selalu string desimal, maksimal 2 angka di belakang koma. */
export const moneySchema = z
  .string()
  .trim()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'Angka desimal tanpa tanda, maksimal 2 angka di belakang koma, misal "150000.00"')
  .meta({ example: '150000.00' });

export const money = (v: DecimalValue) => new Decimal(v);
export const fmt = (v: DecimalValue) => new Decimal(v).toFixed(2);
