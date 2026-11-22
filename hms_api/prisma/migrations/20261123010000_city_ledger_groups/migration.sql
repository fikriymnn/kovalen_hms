-- CreateEnum
CREATE TYPE "folio_type" AS ENUM ('GUEST', 'MASTER', 'NON_GUEST');

-- CreateEnum
CREATE TYPE "company_type" AS ENUM ('CORPORATE', 'TRAVEL_AGENT', 'GOVERNMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "ar_invoice_status" AS ENUM ('OPEN', 'PAID', 'VOID');

-- CreateEnum
CREATE TYPE "group_status" AS ENUM ('TENTATIVE', 'DEFINITE', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "transaction_code_group" ADD VALUE 'AR_PAYMENT';
ALTER TYPE "transaction_code_group" ADD VALUE 'AR_ADJUSTMENT';

-- AlterTable
ALTER TABLE "folios" ADD COLUMN     "company_id" UUID,
ADD COLUMN     "group_id" UUID,
ADD COLUMN     "type" "folio_type" NOT NULL DEFAULT 'GUEST';

-- AlterTable
ALTER TABLE "reservations" ADD COLUMN     "company_id" UUID,
ADD COLUMN     "group_id" UUID;

-- AlterTable
ALTER TABLE "transaction_codes" ADD COLUMN     "ar_transfer" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "companies" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "company_type" NOT NULL DEFAULT 'CORPORATE',
    "legal_name" TEXT,
    "npwp" TEXT,
    "address" TEXT,
    "city" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "contact_name" TEXT,
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ar_accounts" (
    "id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "credit_limit" DECIMAL(18,2),
    "term_days" INTEGER NOT NULL DEFAULT 30,
    "credit_hold" BOOLEAN NOT NULL DEFAULT false,
    "billing_email" TEXT,
    "billing_address" TEXT,
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "ar_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ar_invoices" (
    "id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "ar_account_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "folio_id" UUID,
    "folio_line_id" UUID,
    "description" TEXT NOT NULL,
    "invoice_date" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "settled_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "status" "ar_invoice_status" NOT NULL DEFAULT 'OPEN',
    "journal_entry_id" UUID,
    "voided_at" TIMESTAMPTZ(3),
    "voided_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "ar_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ar_payments" (
    "id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "ar_account_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "payment_date" DATE NOT NULL,
    "transaction_code_id" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "allocated_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "reference" TEXT,
    "note" TEXT,
    "journal_entry_id" UUID NOT NULL,
    "shift_id" UUID,
    "voided_at" TIMESTAMPTZ(3),
    "voided_by" UUID,
    "void_date" DATE,
    "void_reason" TEXT,
    "void_journal_entry_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "ar_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ar_allocations" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "ar_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ar_credit_notes" (
    "id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "ar_account_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "note_date" DATE NOT NULL,
    "transaction_code_id" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "journal_entry_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "ar_credit_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reservation_groups" (
    "id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "group_status" NOT NULL DEFAULT 'TENTATIVE',
    "company_id" UUID,
    "ar_account_id" UUID,
    "contact_name" TEXT,
    "contact_phone" TEXT,
    "contact_email" TEXT,
    "arrival_date" DATE NOT NULL,
    "departure_date" DATE NOT NULL,
    "cut_off_date" DATE NOT NULL,
    "rate_plan_id" UUID NOT NULL,
    "notes" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by" UUID,
    "cancel_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "reservation_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "group_blocks" (
    "group_id" UUID NOT NULL,
    "room_type_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "rooms" INTEGER NOT NULL,
    "rate" DECIMAL(18,2),

    CONSTRAINT "group_blocks_pkey" PRIMARY KEY ("group_id","room_type_id","date")
);

-- CreateIndex
CREATE INDEX "folios_group_id_idx" ON "folios"("group_id");

-- CreateIndex
CREATE INDEX "reservations_group_id_idx" ON "reservations"("group_id");

-- CreateIndex
CREATE INDEX "reservations_company_id_idx" ON "reservations"("company_id");

-- CreateIndex
CREATE INDEX "companies_organization_id_name_idx" ON "companies"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "companies_organization_id_code_key" ON "companies"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "ar_accounts_property_id_code_key" ON "ar_accounts"("property_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "ar_accounts_property_id_company_id_key" ON "ar_accounts"("property_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "ar_invoices_folio_line_id_key" ON "ar_invoices"("folio_line_id");

-- CreateIndex
CREATE INDEX "ar_invoices_ar_account_id_status_idx" ON "ar_invoices"("ar_account_id", "status");

-- CreateIndex
CREATE INDEX "ar_invoices_property_id_status_due_date_idx" ON "ar_invoices"("property_id", "status", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "ar_invoices_property_id_number_key" ON "ar_invoices"("property_id", "number");

-- CreateIndex
CREATE INDEX "ar_payments_ar_account_id_idx" ON "ar_payments"("ar_account_id");

-- CreateIndex
CREATE INDEX "ar_payments_shift_id_idx" ON "ar_payments"("shift_id");

-- CreateIndex
CREATE UNIQUE INDEX "ar_payments_property_id_number_key" ON "ar_payments"("property_id", "number");

-- CreateIndex
CREATE INDEX "ar_allocations_payment_id_idx" ON "ar_allocations"("payment_id");

-- CreateIndex
CREATE INDEX "ar_allocations_invoice_id_idx" ON "ar_allocations"("invoice_id");

-- CreateIndex
CREATE INDEX "ar_credit_notes_invoice_id_idx" ON "ar_credit_notes"("invoice_id");

-- CreateIndex
CREATE INDEX "ar_credit_notes_ar_account_id_idx" ON "ar_credit_notes"("ar_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "ar_credit_notes_property_id_number_key" ON "ar_credit_notes"("property_id", "number");

-- CreateIndex
CREATE INDEX "reservation_groups_property_id_arrival_date_idx" ON "reservation_groups"("property_id", "arrival_date");

-- CreateIndex
CREATE UNIQUE INDEX "reservation_groups_property_id_number_key" ON "reservation_groups"("property_id", "number");

-- CreateIndex
CREATE INDEX "group_blocks_room_type_id_date_idx" ON "group_blocks"("room_type_id", "date");

-- AddForeignKey
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "reservation_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "folios" ADD CONSTRAINT "folios_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "folios" ADD CONSTRAINT "folios_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "reservation_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "companies" ADD CONSTRAINT "companies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_accounts" ADD CONSTRAINT "ar_accounts_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_accounts" ADD CONSTRAINT "ar_accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_invoices" ADD CONSTRAINT "ar_invoices_ar_account_id_fkey" FOREIGN KEY ("ar_account_id") REFERENCES "ar_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_invoices" ADD CONSTRAINT "ar_invoices_folio_id_fkey" FOREIGN KEY ("folio_id") REFERENCES "folios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_payments" ADD CONSTRAINT "ar_payments_ar_account_id_fkey" FOREIGN KEY ("ar_account_id") REFERENCES "ar_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_payments" ADD CONSTRAINT "ar_payments_transaction_code_id_fkey" FOREIGN KEY ("transaction_code_id") REFERENCES "transaction_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_payments" ADD CONSTRAINT "ar_payments_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "cashier_shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_allocations" ADD CONSTRAINT "ar_allocations_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "ar_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_allocations" ADD CONSTRAINT "ar_allocations_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "ar_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_credit_notes" ADD CONSTRAINT "ar_credit_notes_ar_account_id_fkey" FOREIGN KEY ("ar_account_id") REFERENCES "ar_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_credit_notes" ADD CONSTRAINT "ar_credit_notes_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "ar_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_credit_notes" ADD CONSTRAINT "ar_credit_notes_transaction_code_id_fkey" FOREIGN KEY ("transaction_code_id") REFERENCES "transaction_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_groups" ADD CONSTRAINT "reservation_groups_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_groups" ADD CONSTRAINT "reservation_groups_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_groups" ADD CONSTRAINT "reservation_groups_ar_account_id_fkey" FOREIGN KEY ("ar_account_id") REFERENCES "ar_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_groups" ADD CONSTRAINT "reservation_groups_rate_plan_id_fkey" FOREIGN KEY ("rate_plan_id") REFERENCES "rate_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_blocks" ADD CONSTRAINT "group_blocks_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "reservation_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_blocks" ADD CONSTRAINT "group_blocks_room_type_id_fkey" FOREIGN KEY ("room_type_id") REFERENCES "room_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
