-- CreateTable
CREATE TABLE "credit_accounts" (
    "user_id" TEXT NOT NULL,
    "balance" INTEGER NOT NULL,
    "reserved" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "credit_accounts_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "credit_reservations" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'held',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settled_at" TIMESTAMP(3),

    CONSTRAINT "credit_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_transactions" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "reference_id" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generation_jobs" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "template_id" TEXT NOT NULL,
    "template_version" TEXT NOT NULL,
    "model_key" TEXT NOT NULL,
    "product_id" UUID NOT NULL,
    "aspect_ratio" TEXT NOT NULL,
    "quality" TEXT NOT NULL,
    "text_mode" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "item_count" INTEGER NOT NULL,
    "credit_cost" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "generation_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generation_items" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "index" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "prompt_spec" JSONB NOT NULL,
    "references" JSONB NOT NULL,
    "credit_cost" INTEGER NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "uncertain_retries" INTEGER NOT NULL DEFAULT 0,
    "provider_request_id" TEXT,
    "error_code" TEXT,
    "error_message" TEXT,
    "media_asset_id" UUID,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "generation_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generation_attempts" (
    "id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "attempt_no" INTEGER NOT NULL,
    "provider" TEXT NOT NULL,
    "model_key" TEXT NOT NULL,
    "provider_model_id" TEXT NOT NULL,
    "provider_request_id" TEXT,
    "outcome" TEXT NOT NULL,
    "error_kind" TEXT,
    "error_message" TEXT,
    "duration_ms" INTEGER,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "estimated_cost_usd" DECIMAL(10,5),
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "generation_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_assets" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "generation_item_id" UUID,
    "generation_job_id" UUID,
    "product_id" UUID,
    "template_id" TEXT,
    "model_key" TEXT,
    "storage_key" TEXT NOT NULL,
    "variants" JSONB NOT NULL,
    "content_type" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "credit_reservations_status_created_at_idx" ON "credit_reservations"("status", "created_at");

-- CreateIndex
CREATE INDEX "credit_reservations_user_id_idx" ON "credit_reservations"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_transactions_idempotency_key_key" ON "credit_transactions"("idempotency_key");

-- CreateIndex
CREATE INDEX "credit_transactions_user_id_created_at_idx" ON "credit_transactions"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "generation_jobs_user_id_created_at_id_idx" ON "generation_jobs"("user_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "generation_items_job_id_index_idx" ON "generation_items"("job_id", "index");

-- CreateIndex
CREATE INDEX "generation_items_status_updated_at_idx" ON "generation_items"("status", "updated_at");

-- CreateIndex
CREATE INDEX "generation_attempts_item_id_idx" ON "generation_attempts"("item_id");

-- CreateIndex
CREATE INDEX "generation_attempts_started_at_idx" ON "generation_attempts"("started_at");

-- CreateIndex
CREATE UNIQUE INDEX "media_assets_generation_item_id_key" ON "media_assets"("generation_item_id");

-- CreateIndex
CREATE INDEX "media_assets_user_id_deleted_at_created_at_id_idx" ON "media_assets"("user_id", "deleted_at", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "media_assets_generation_job_id_idx" ON "media_assets"("generation_job_id");

-- AddForeignKey
ALTER TABLE "generation_items" ADD CONSTRAINT "generation_items_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "generation_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_attempts" ADD CONSTRAINT "generation_attempts_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "generation_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Credit invariants: the ledger can never overspend or go negative, whatever the code does.
ALTER TABLE "credit_accounts" ADD CONSTRAINT "credit_accounts_balance_non_negative" CHECK ("balance" >= 0);
ALTER TABLE "credit_accounts" ADD CONSTRAINT "credit_accounts_reserved_non_negative" CHECK ("reserved" >= 0);
ALTER TABLE "credit_accounts" ADD CONSTRAINT "credit_accounts_reserved_within_balance" CHECK ("reserved" <= "balance");
ALTER TABLE "credit_reservations" ADD CONSTRAINT "credit_reservations_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "credit_reservations" ADD CONSTRAINT "credit_reservations_status_valid" CHECK ("status" IN ('held', 'captured', 'released'));

-- Outbox relay only scans unpublished rows: keep that index tiny.
CREATE INDEX "outbox_events_unpublished_idx" ON "outbox_events" ("available_at") WHERE "published_at" IS NULL;
