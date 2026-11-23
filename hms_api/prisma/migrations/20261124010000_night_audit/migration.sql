-- CreateEnum
CREATE TYPE "night_audit_status" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "night_audit_report_kind" AS ENUM ('MANAGER_FLASH', 'OCCUPANCY', 'REVENUE', 'TRIAL_BALANCE', 'HIGH_BALANCE', 'RATE_VARIANCE', 'NO_SHOW_CANCEL');

-- AlterTable
ALTER TABLE "rate_plans" ADD COLUMN     "no_show_penalty" "policy_amount" NOT NULL DEFAULT 'FIRST_NIGHT',
ADD COLUMN     "no_show_percent" DECIMAL(5,2);

-- AlterTable
ALTER TABLE "reservations" ADD COLUMN     "no_show_at" TIMESTAMPTZ(3),
ADD COLUMN     "no_show_by" UUID;

-- CreateTable
CREATE TABLE "night_audits" (
    "id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "business_date" DATE NOT NULL,
    "status" "night_audit_status" NOT NULL DEFAULT 'RUNNING',
    "steps" JSONB NOT NULL DEFAULT '{}',
    "error" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_by" UUID NOT NULL,
    "completed_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "night_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "night_audit_reports" (
    "id" UUID NOT NULL,
    "night_audit_id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "business_date" DATE NOT NULL,
    "kind" "night_audit_report_kind" NOT NULL,
    "data" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "night_audit_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "night_audits_property_id_business_date_key" ON "night_audits"("property_id", "business_date");

-- CreateIndex
CREATE INDEX "night_audit_reports_property_id_business_date_idx" ON "night_audit_reports"("property_id", "business_date");

-- CreateIndex
CREATE UNIQUE INDEX "night_audit_reports_night_audit_id_kind_key" ON "night_audit_reports"("night_audit_id", "kind");

-- AddForeignKey
ALTER TABLE "night_audits" ADD CONSTRAINT "night_audits_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "night_audit_reports" ADD CONSTRAINT "night_audit_reports_night_audit_id_fkey" FOREIGN KEY ("night_audit_id") REFERENCES "night_audits"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
