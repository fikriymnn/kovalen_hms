-- CreateEnum
CREATE TYPE "reservation_billing" AS ENUM ('GUEST_PAYS', 'ROOM_TO_COMPANY', 'ALL_TO_COMPANY');

-- CreateEnum
CREATE TYPE "group_billing" AS ENUM ('GUEST_PAYS', 'ROOM_TO_MASTER', 'ALL_TO_MASTER');

-- CreateEnum
CREATE TYPE "route_scope" AS ENUM ('ROOM', 'ALL', 'CODES');

-- AlterTable
ALTER TABLE "rate_plans" ADD COLUMN     "restricted" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "reservation_groups" ADD COLUMN     "billing" "group_billing" NOT NULL DEFAULT 'GUEST_PAYS';

-- AlterTable
ALTER TABLE "reservations" ADD COLUMN     "billing" "reservation_billing" NOT NULL DEFAULT 'GUEST_PAYS';

-- CreateTable
CREATE TABLE "folio_routes" (
    "id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "reservation_room_id" UUID NOT NULL,
    "target_folio_id" UUID NOT NULL,
    "scope" "route_scope" NOT NULL,
    "transaction_code_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "folio_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_rate_plans" (
    "company_id" UUID NOT NULL,
    "rate_plan_id" UUID NOT NULL,
    "valid_from" DATE,
    "valid_to" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_rate_plans_pkey" PRIMARY KEY ("company_id","rate_plan_id")
);

-- CreateIndex
CREATE INDEX "folio_routes_reservation_room_id_is_active_idx" ON "folio_routes"("reservation_room_id", "is_active");

-- CreateIndex
CREATE INDEX "company_rate_plans_rate_plan_id_idx" ON "company_rate_plans"("rate_plan_id");

-- AddForeignKey
ALTER TABLE "folio_routes" ADD CONSTRAINT "folio_routes_reservation_room_id_fkey" FOREIGN KEY ("reservation_room_id") REFERENCES "reservation_rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "folio_routes" ADD CONSTRAINT "folio_routes_target_folio_id_fkey" FOREIGN KEY ("target_folio_id") REFERENCES "folios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_rate_plans" ADD CONSTRAINT "company_rate_plans_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_rate_plans" ADD CONSTRAINT "company_rate_plans_rate_plan_id_fkey" FOREIGN KEY ("rate_plan_id") REFERENCES "rate_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
