-- DropIndex
DROP INDEX "sync_outbox_sent_at_created_at_idx";

-- AlterTable
ALTER TABLE "sync_outbox" ADD COLUMN     "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "sync_outbox_sent_at_next_attempt_at_idx" ON "sync_outbox"("sent_at", "next_attempt_at");
