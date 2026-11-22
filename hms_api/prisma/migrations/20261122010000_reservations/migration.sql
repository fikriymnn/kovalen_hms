-- CreateEnum
CREATE TYPE "reservation_status" AS ENUM ('TENTATIVE', 'CONFIRMED', 'GUARANTEED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED', 'NO_SHOW');

-- CreateEnum
CREATE TYPE "reservation_source" AS ENUM ('WALK_IN', 'PHONE', 'EMAIL', 'WEBSITE', 'OTA', 'CORPORATE', 'TRAVEL_AGENT', 'OTHER');

-- CreateEnum
CREATE TYPE "id_type" AS ENUM ('KTP', 'PASSPORT', 'SIM', 'KITAS', 'OTHER');

-- CreateEnum
CREATE TYPE "policy_amount" AS ENUM ('NONE', 'FIRST_NIGHT', 'PERCENT', 'FULL');

-- CreateTable
CREATE TABLE "guests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "full_name" TEXT NOT NULL,
    "title" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "id_type" "id_type",
    "id_number" TEXT,
    "nationality" CHAR(2),
    "birth_date" DATE,
    "address" TEXT,
    "city" TEXT,
    "notes" TEXT,
    "is_vip" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "guests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_plans" (
    "id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" JSONB NOT NULL,
    "description" JSONB,
    "transaction_code_id" UUID NOT NULL,
    "includes_breakfast" BOOLEAN NOT NULL DEFAULT false,
    "min_stay" INTEGER NOT NULL DEFAULT 1,
    "free_cancel_days" INTEGER,
    "cancel_penalty" "policy_amount" NOT NULL DEFAULT 'FIRST_NIGHT',
    "cancel_percent" DECIMAL(5,2),
    "deposit" "policy_amount" NOT NULL DEFAULT 'NONE',
    "deposit_percent" DECIMAL(5,2),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rate_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_plan_prices" (
    "rate_plan_id" UUID NOT NULL,
    "room_type_id" UUID NOT NULL,
    "weekday_amount" DECIMAL(18,2) NOT NULL,
    "weekend_amount" DECIMAL(18,2),
    "extra_adult_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "extra_child_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rate_plan_prices_pkey" PRIMARY KEY ("rate_plan_id","room_type_id")
);

-- CreateTable
CREATE TABLE "rate_days" (
    "rate_plan_id" UUID NOT NULL,
    "room_type_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(18,2),
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "min_stay" INTEGER,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rate_days_pkey" PRIMARY KEY ("rate_plan_id","room_type_id","date")
);

-- CreateTable
CREATE TABLE "reservations" (
    "id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "status" "reservation_status" NOT NULL DEFAULT 'CONFIRMED',
    "guest_id" UUID NOT NULL,
    "source" "reservation_source" NOT NULL DEFAULT 'PHONE',
    "channel_ref" TEXT,
    "arrival_date" DATE NOT NULL,
    "departure_date" DATE NOT NULL,
    "notes" TEXT,
    "special_requests" TEXT,
    "confirmed_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by" UUID,
    "cancel_reason" TEXT,
    "cancel_penalty" DECIMAL(18,2),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "reservations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reservation_rooms" (
    "id" UUID NOT NULL,
    "reservation_id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "room_type_id" UUID NOT NULL,
    "room_id" UUID,
    "rate_plan_id" UUID NOT NULL,
    "arrival_date" DATE NOT NULL,
    "departure_date" DATE NOT NULL,
    "adults" INTEGER NOT NULL DEFAULT 1,
    "children" INTEGER NOT NULL DEFAULT 0,
    "guest_name" TEXT,
    "rate_override" BOOLEAN NOT NULL DEFAULT false,
    "status" "reservation_status" NOT NULL DEFAULT 'CONFIRMED',

    CONSTRAINT "reservation_rooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reservation_nights" (
    "reservation_room_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "reservation_nights_pkey" PRIMARY KEY ("reservation_room_id","date")
);

-- CreateTable
CREATE TABLE "reservation_deposits" (
    "id" UUID NOT NULL,
    "reservation_id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "transaction_code_id" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "journal_entry_id" UUID NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "reservation_deposits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "guests_organization_id_phone_idx" ON "guests"("organization_id", "phone");

-- CreateIndex
CREATE INDEX "guests_organization_id_email_idx" ON "guests"("organization_id", "email");

-- CreateIndex
CREATE INDEX "guests_organization_id_id_number_idx" ON "guests"("organization_id", "id_number");

-- CreateIndex
CREATE UNIQUE INDEX "rate_plans_property_id_code_key" ON "rate_plans"("property_id", "code");

-- CreateIndex
CREATE INDEX "reservations_property_id_arrival_date_idx" ON "reservations"("property_id", "arrival_date");

-- CreateIndex
CREATE INDEX "reservations_property_id_status_idx" ON "reservations"("property_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "reservations_property_id_number_key" ON "reservations"("property_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "reservations_property_id_source_channel_ref_key" ON "reservations"("property_id", "source", "channel_ref");

-- CreateIndex
CREATE INDEX "reservation_rooms_property_id_room_type_id_arrival_date_idx" ON "reservation_rooms"("property_id", "room_type_id", "arrival_date");

-- CreateIndex
CREATE INDEX "reservation_rooms_room_id_idx" ON "reservation_rooms"("room_id");

-- CreateIndex
CREATE UNIQUE INDEX "reservation_rooms_reservation_id_line_no_key" ON "reservation_rooms"("reservation_id", "line_no");

-- CreateIndex
CREATE INDEX "reservation_deposits_reservation_id_idx" ON "reservation_deposits"("reservation_id");

-- CreateIndex
CREATE UNIQUE INDEX "reservation_deposits_property_id_number_key" ON "reservation_deposits"("property_id", "number");

-- AddForeignKey
ALTER TABLE "guests" ADD CONSTRAINT "guests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_plans" ADD CONSTRAINT "rate_plans_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_plans" ADD CONSTRAINT "rate_plans_transaction_code_id_fkey" FOREIGN KEY ("transaction_code_id") REFERENCES "transaction_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_plan_prices" ADD CONSTRAINT "rate_plan_prices_rate_plan_id_fkey" FOREIGN KEY ("rate_plan_id") REFERENCES "rate_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_plan_prices" ADD CONSTRAINT "rate_plan_prices_room_type_id_fkey" FOREIGN KEY ("room_type_id") REFERENCES "room_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_days" ADD CONSTRAINT "rate_days_rate_plan_id_fkey" FOREIGN KEY ("rate_plan_id") REFERENCES "rate_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_days" ADD CONSTRAINT "rate_days_room_type_id_fkey" FOREIGN KEY ("room_type_id") REFERENCES "room_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_guest_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_rooms" ADD CONSTRAINT "reservation_rooms_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_rooms" ADD CONSTRAINT "reservation_rooms_room_type_id_fkey" FOREIGN KEY ("room_type_id") REFERENCES "room_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_rooms" ADD CONSTRAINT "reservation_rooms_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_rooms" ADD CONSTRAINT "reservation_rooms_rate_plan_id_fkey" FOREIGN KEY ("rate_plan_id") REFERENCES "rate_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_nights" ADD CONSTRAINT "reservation_nights_reservation_room_id_fkey" FOREIGN KEY ("reservation_room_id") REFERENCES "reservation_rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_deposits" ADD CONSTRAINT "reservation_deposits_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
