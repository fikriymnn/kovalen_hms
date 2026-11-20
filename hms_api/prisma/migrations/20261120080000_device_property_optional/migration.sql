-- DropForeignKey
ALTER TABLE "devices" DROP CONSTRAINT "devices_property_id_fkey";

-- AlterTable
ALTER TABLE "devices" ALTER COLUMN "property_id" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE SET NULL ON UPDATE CASCADE;
