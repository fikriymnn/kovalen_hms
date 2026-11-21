-- AlterTable
ALTER TABLE "license_state" ADD COLUMN     "installed_at" TIMESTAMPTZ(3),
ADD COLUMN     "installed_by" UUID;
