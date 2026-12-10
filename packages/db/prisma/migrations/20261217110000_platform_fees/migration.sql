-- Fixed monthly platform fee for custom-plan customers, and the real Google Cloud bill per month.

CREATE TABLE "platform_fee_rates" (
    "id" UUID NOT NULL,
    "scope" TEXT NOT NULL,
    "effective_month" TEXT NOT NULL,
    "amount_cents" INTEGER,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "platform_fee_rates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "platform_fee_rates_scope_effective_month_key" ON "platform_fee_rates"("scope", "effective_month");

CREATE TABLE "platform_fees" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "rate_cents" INTEGER NOT NULL,
    "days" INTEGER NOT NULL,
    "days_in_month" INTEGER NOT NULL,
    "price_micros" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "invoice_id" UUID,
    CONSTRAINT "platform_fees_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "platform_fees_user_id_month_key" ON "platform_fees"("user_id", "month");
CREATE INDEX "platform_fees_month_idx" ON "platform_fees"("month");

CREATE TABLE "cloud_bill_months" (
    "month" TEXT NOT NULL,
    "group" TEXT NOT NULL,
    "cost_micros" BIGINT NOT NULL,
    "services" TEXT[],
    "read_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "cloud_bill_months_pkey" PRIMARY KEY ("month", "group")
);
