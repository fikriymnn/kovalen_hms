-- CreateEnum
CREATE TYPE "room_block_kind" AS ENUM ('OOO', 'OOS');

-- CreateEnum
CREATE TYPE "room_block_status" AS ENUM ('ACTIVE', 'RELEASED');

-- CreateEnum
CREATE TYPE "hk_status_source" AS ENUM ('HK', 'FO', 'NIGHT_AUDIT', 'SYSTEM');

-- CreateEnum
CREATE TYPE "hk_task_type" AS ENUM ('DEPARTURE', 'STAYOVER', 'ARRIVAL', 'VACANT');

-- CreateEnum
CREATE TYPE "hk_task_status" AS ENUM ('PENDING', 'IN_PROGRESS', 'DONE', 'INSPECTED', 'REJECTED');

-- CreateEnum
CREATE TYPE "hk_observed" AS ENUM ('VACANT', 'OCCUPIED', 'SLEEP_OUT');

-- CreateEnum
CREATE TYPE "hk_discrepancy_kind" AS ENUM ('SKIP', 'SLEEP_OUT', 'OCCUPIED_NO_STAY');

-- CreateEnum
CREATE TYPE "hk_discrepancy_status" AS ENUM ('OPEN', 'RESOLVED');

-- AlterTable
ALTER TABLE "room_types" ADD COLUMN     "cleaning_credits" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "rooms" ADD COLUMN     "dnd" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "make_up_room" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "turndown" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "room_blocks" (
    "id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "kind" "room_block_kind" NOT NULL,
    "from_date" DATE NOT NULL,
    "to_date" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "room_block_status" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,
    "released_at" TIMESTAMPTZ(3),
    "released_by" UUID,

    CONSTRAINT "room_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "room_status_logs" (
    "id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "from_status" "hk_status" NOT NULL,
    "to_status" "hk_status" NOT NULL,
    "source" "hk_status_source" NOT NULL,
    "note" TEXT,
    "user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "room_status_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hk_assignments" (
    "id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "business_date" DATE NOT NULL,
    "room_id" UUID NOT NULL,
    "attendant_id" UUID NOT NULL,
    "task" "hk_task_type" NOT NULL,
    "credits" DECIMAL(5,2) NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 3,
    "status" "hk_task_status" NOT NULL DEFAULT 'PENDING',
    "checklist" JSONB,
    "note" TEXT,
    "reject_note" TEXT,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "inspected_at" TIMESTAMPTZ(3),
    "inspected_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "hk_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hk_checklist_items" (
    "id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "room_type_id" UUID,
    "label" JSONB NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hk_checklist_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hk_discrepancies" (
    "id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "business_date" DATE NOT NULL,
    "room_id" UUID NOT NULL,
    "observed" "hk_observed" NOT NULL,
    "fo_occupied" BOOLEAN NOT NULL,
    "kind" "hk_discrepancy_kind" NOT NULL,
    "note" TEXT,
    "status" "hk_discrepancy_status" NOT NULL DEFAULT 'OPEN',
    "resolution" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,
    "resolved_at" TIMESTAMPTZ(3),
    "resolved_by" UUID,

    CONSTRAINT "hk_discrepancies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "room_blocks_property_id_status_idx" ON "room_blocks"("property_id", "status");

-- CreateIndex
CREATE INDEX "room_blocks_room_id_idx" ON "room_blocks"("room_id");

-- CreateIndex
CREATE INDEX "room_status_logs_room_id_created_at_idx" ON "room_status_logs"("room_id", "created_at");

-- CreateIndex
CREATE INDEX "hk_assignments_property_id_business_date_idx" ON "hk_assignments"("property_id", "business_date");

-- CreateIndex
CREATE INDEX "hk_assignments_attendant_id_business_date_idx" ON "hk_assignments"("attendant_id", "business_date");

-- CreateIndex
CREATE UNIQUE INDEX "hk_assignments_room_id_business_date_key" ON "hk_assignments"("room_id", "business_date");

-- CreateIndex
CREATE INDEX "hk_checklist_items_property_id_room_type_id_idx" ON "hk_checklist_items"("property_id", "room_type_id");

-- CreateIndex
CREATE INDEX "hk_discrepancies_property_id_status_idx" ON "hk_discrepancies"("property_id", "status");

-- AddForeignKey
ALTER TABLE "room_blocks" ADD CONSTRAINT "room_blocks_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_status_logs" ADD CONSTRAINT "room_status_logs_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hk_assignments" ADD CONSTRAINT "hk_assignments_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hk_assignments" ADD CONSTRAINT "hk_assignments_attendant_id_fkey" FOREIGN KEY ("attendant_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hk_checklist_items" ADD CONSTRAINT "hk_checklist_items_room_type_id_fkey" FOREIGN KEY ("room_type_id") REFERENCES "room_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hk_discrepancies" ADD CONSTRAINT "hk_discrepancies_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
