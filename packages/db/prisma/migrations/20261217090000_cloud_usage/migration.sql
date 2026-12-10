-- Cloud usage per user per UTC day (storage byte-days, signed-URL egress, API and worker time).
CREATE TABLE "cloud_usage_days" (
    "user_id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "storage_bytes" BIGINT,
    "egress_bytes" BIGINT,
    "api_ms" BIGINT NOT NULL DEFAULT 0,
    "worker_ms" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "cloud_usage_days_pkey" PRIMARY KEY ("user_id", "day")
);
CREATE INDEX "cloud_usage_days_day_idx" ON "cloud_usage_days"("day");

CREATE TABLE "cloud_usage_flushes" (
    "id" TEXT NOT NULL,
    "applied_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "cloud_usage_flushes_pkey" PRIMARY KEY ("id")
);
