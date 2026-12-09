-- Real cloud costs replace the 5% hosting surcharge on custom-plan charges.

-- Unit prices (USD) cloud usage is charged at; no row = the defaults in cloud-usage contracts.
CREATE TABLE "cloud_prices" (
    "id" TEXT NOT NULL,
    "storage_usd_per_gib_month" DOUBLE PRECISION NOT NULL,
    "egress_usd_per_gib" DOUBLE PRECISION NOT NULL,
    "api_usd_per_vcpu_second" DOUBLE PRECISION NOT NULL,
    "api_usd_per_gib_second" DOUBLE PRECISION NOT NULL,
    "worker_usd_per_vcpu_second" DOUBLE PRECISION NOT NULL,
    "worker_usd_per_gib_second" DOUBLE PRECISION NOT NULL,
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "cloud_prices_pkey" PRIMARY KEY ("id")
);

-- One custom-plan customer's cloud costs per UTC day.
CREATE TABLE "cloud_charges" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "storage_gib_days" DOUBLE PRECISION NOT NULL,
    "egress_gib" DOUBLE PRECISION NOT NULL,
    "compute_seconds" DOUBLE PRECISION NOT NULL,
    "storage_micros" INTEGER NOT NULL,
    "egress_micros" INTEGER NOT NULL,
    "compute_micros" INTEGER NOT NULL,
    "price_micros" INTEGER NOT NULL,
    "fx_rate" DOUBLE PRECISION NOT NULL,
    "prices" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "invoice_id" UUID,
    CONSTRAINT "cloud_charges_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "cloud_charges_user_id_day_key" ON "cloud_charges"("user_id", "day");
CREATE INDEX "cloud_charges_day_idx" ON "cloud_charges"("day");
CREATE INDEX "cloud_charges_invoice_id_idx" ON "cloud_charges"("invoice_id");

-- Every charge so far carries the 5%; new ones don't (they stay exactly as they were billed).
ALTER TABLE "usage_charges" ADD COLUMN "overhead_bps" INTEGER NOT NULL DEFAULT 0;
UPDATE "usage_charges" SET "overhead_bps" = 500;
