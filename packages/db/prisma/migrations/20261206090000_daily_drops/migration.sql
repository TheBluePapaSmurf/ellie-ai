-- AlterTable
ALTER TABLE "products" ADD COLUMN     "favorite" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "daily_schedules" (
    "user_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "product_count" INTEGER NOT NULL DEFAULT 10,
    "run_hour" INTEGER NOT NULL DEFAULT 7,
    "timezone" TEXT NOT NULL DEFAULT 'Europe/Amsterdam',
    "model_key" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'nl',
    "avatar_id" UUID,
    "templates" TEXT[],
    "last_run_date" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "daily_schedules_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "daily_runs" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "run_date" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "skip_reason" TEXT,
    "credit_cost" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "daily_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_entries" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "product_id" UUID NOT NULL,
    "template_id" TEXT NOT NULL,
    "job_id" UUID,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "caption" TEXT,
    "hashtags" TEXT[],
    "offer" JSONB,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daily_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_pins" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "product_id" UUID NOT NULL,
    "offer" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daily_pins_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "daily_schedules_enabled_idx" ON "daily_schedules"("enabled");

-- CreateIndex
CREATE INDEX "daily_runs_status_expires_at_idx" ON "daily_runs"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "daily_runs_user_id_run_date_key" ON "daily_runs"("user_id", "run_date");

-- CreateIndex
CREATE INDEX "daily_entries_run_id_position_idx" ON "daily_entries"("run_id", "position");

-- CreateIndex
CREATE INDEX "daily_entries_user_id_product_id_created_at_idx" ON "daily_entries"("user_id", "product_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "daily_pins_user_id_product_id_key" ON "daily_pins"("user_id", "product_id");

-- AddForeignKey
ALTER TABLE "daily_entries" ADD CONSTRAINT "daily_entries_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "daily_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

