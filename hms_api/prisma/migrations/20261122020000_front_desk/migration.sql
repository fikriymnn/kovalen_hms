-- CreateEnum
CREATE TYPE "shift_status" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "folio_status" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "folio_line_kind" AS ENUM ('CHARGE', 'PAYMENT', 'TRANSFER');

-- AlterTable
ALTER TABLE "reservation_deposits" ADD COLUMN     "shift_id" UUID;

-- AlterTable
ALTER TABLE "reservation_rooms" ADD COLUMN     "checked_in_at" TIMESTAMPTZ(3),
ADD COLUMN     "checked_in_by" UUID,
ADD COLUMN     "checked_out_at" TIMESTAMPTZ(3),
ADD COLUMN     "checked_out_by" UUID;

-- AlterTable
ALTER TABLE "transaction_codes" ADD COLUMN     "is_cash" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "cashier_shifts" (
    "id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "business_date" DATE NOT NULL,
    "status" "shift_status" NOT NULL DEFAULT 'OPEN',
    "opening_cash" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "expected_cash" DECIMAL(18,2),
    "counted_cash" DECIMAL(18,2),
    "note" TEXT,
    "opened_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),
    "closed_by" UUID,

    CONSTRAINT "cashier_shifts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "folios" (
    "id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "reservation_id" UUID,
    "reservation_room_id" UUID,
    "guest_id" UUID,
    "name" TEXT NOT NULL,
    "status" "folio_status" NOT NULL DEFAULT 'OPEN',
    "invoice_number" TEXT,
    "closed_at" TIMESTAMPTZ(3),
    "closed_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "folios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "folio_lines" (
    "id" UUID NOT NULL,
    "folio_id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "business_date" DATE NOT NULL,
    "kind" "folio_line_kind" NOT NULL,
    "transaction_code_id" UUID,
    "code" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "input_amount" DECIMAL(18,2) NOT NULL,
    "base_amount" DECIMAL(18,2) NOT NULL,
    "tax_amount" DECIMAL(18,2) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "journal_entry_id" UUID,
    "void_of_id" UUID,
    "transfer_id" UUID,
    "shift_id" UUID,
    "reference" TEXT,
    "reservation_deposit_id" UUID,
    "reservation_room_id" UUID,
    "night_date" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "folio_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cashier_shifts_property_id_business_date_idx" ON "cashier_shifts"("property_id", "business_date");

-- CreateIndex
CREATE UNIQUE INDEX "cashier_shifts_property_id_number_key" ON "cashier_shifts"("property_id", "number");

-- CreateIndex
CREATE INDEX "folios_reservation_room_id_idx" ON "folios"("reservation_room_id");

-- CreateIndex
CREATE INDEX "folios_reservation_id_idx" ON "folios"("reservation_id");

-- CreateIndex
CREATE INDEX "folios_property_id_status_idx" ON "folios"("property_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "folios_property_id_number_key" ON "folios"("property_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "folio_lines_void_of_id_key" ON "folio_lines"("void_of_id");

-- CreateIndex
CREATE UNIQUE INDEX "folio_lines_reservation_deposit_id_key" ON "folio_lines"("reservation_deposit_id");

-- CreateIndex
CREATE INDEX "folio_lines_folio_id_idx" ON "folio_lines"("folio_id");

-- CreateIndex
CREATE INDEX "folio_lines_shift_id_idx" ON "folio_lines"("shift_id");

-- CreateIndex
CREATE INDEX "folio_lines_transfer_id_idx" ON "folio_lines"("transfer_id");

-- CreateIndex
CREATE UNIQUE INDEX "folio_lines_reservation_room_id_night_date_key" ON "folio_lines"("reservation_room_id", "night_date");

-- AddForeignKey
ALTER TABLE "cashier_shifts" ADD CONSTRAINT "cashier_shifts_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashier_shifts" ADD CONSTRAINT "cashier_shifts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "folios" ADD CONSTRAINT "folios_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "folios" ADD CONSTRAINT "folios_reservation_room_id_fkey" FOREIGN KEY ("reservation_room_id") REFERENCES "reservation_rooms"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "folio_lines" ADD CONSTRAINT "folio_lines_folio_id_fkey" FOREIGN KEY ("folio_id") REFERENCES "folios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "folio_lines" ADD CONSTRAINT "folio_lines_transaction_code_id_fkey" FOREIGN KEY ("transaction_code_id") REFERENCES "transaction_codes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "folio_lines" ADD CONSTRAINT "folio_lines_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "cashier_shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
