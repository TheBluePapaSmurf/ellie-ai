-- Custom plans (pay-as-you-go at cost) and their monthly usage invoices.

-- CreateTable
CREATE TABLE "custom_plans" (
    "user_id" TEXT NOT NULL,
    "margin_bps" INTEGER NOT NULL DEFAULT 0,
    "monthly_cap_cents" INTEGER,
    "assigned_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "custom_plans_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "usage_charges" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "model_key" TEXT NOT NULL,
    "provider_cost_micro_usd" INTEGER NOT NULL,
    "price_micros" INTEGER NOT NULL,
    "fx_rate" DOUBLE PRECISION NOT NULL,
    "margin_bps" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'held',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settled_at" TIMESTAMP(3),
    "invoice_id" UUID,

    CONSTRAINT "usage_charges_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "usage_charges_price_check" CHECK ("price_micros" >= 0 AND "provider_cost_micro_usd" >= 0)
);

-- CreateTable
CREATE TABLE "usage_invoices" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "images" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "stripe_invoice_id" TEXT,
    "hosted_url" TEXT,
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "usage_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "usage_charges_user_id_created_at_idx" ON "usage_charges"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "usage_charges_status_invoice_id_idx" ON "usage_charges"("status", "invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "usage_invoices_stripe_invoice_id_key" ON "usage_invoices"("stripe_invoice_id");

-- CreateIndex
CREATE INDEX "usage_invoices_user_id_created_at_idx" ON "usage_invoices"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "usage_invoices_status_idx" ON "usage_invoices"("status");
