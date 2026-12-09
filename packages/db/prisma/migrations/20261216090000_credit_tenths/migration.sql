-- Credits from token costs (phase 3): credits = AI cost in euros / credit value, in TENTHS.
-- Every stored credit amount moves to tenths (×10). Nobody's balance changes in value: 1,900
-- credits become 19,000 tenths = still 1,900 credits. Plan prices and credits are untouched.

UPDATE credit_accounts
SET balance = balance * 10, reserved = reserved * 10, subscription_remaining = subscription_remaining * 10, updated_at = now();
UPDATE credit_reservations SET amount = amount * 10;
UPDATE credit_transactions SET amount = amount * 10;

-- Holds placed from now on remember their rates, so a capture prices the real cost the same way.
-- Existing holds have none: they are captured whole, as priced when they were placed.
ALTER TABLE credit_reservations ADD COLUMN fx_rate DOUBLE PRECISION;
ALTER TABLE credit_reservations ADD COLUMN credit_value_eur DOUBLE PRECISION;
ALTER TABLE credit_reservations ADD COLUMN captured_amount INTEGER;
UPDATE credit_reservations SET captured_amount = amount WHERE status = 'captured';

-- What one credit is worth in euros of AI cost (admin-editable).
CREATE TABLE credit_settings (
  id TEXT PRIMARY KEY,
  credit_value_eur DOUBLE PRECISION NOT NULL CHECK (credit_value_eur > 0),
  updated_by TEXT,
  updated_at TIMESTAMP(3) NOT NULL
);
INSERT INTO credit_settings (id, credit_value_eur, updated_at) VALUES ('default', 0.0043, now());

-- Generation and Daily Drops keep their credit figures in tenths too (column renamed so no
-- reader can mistake the unit).
ALTER TABLE generation_jobs RENAME COLUMN credit_cost TO credit_tenths;
UPDATE generation_jobs SET credit_tenths = credit_tenths * 10;
ALTER TABLE generation_items RENAME COLUMN credit_cost TO credit_tenths;
UPDATE generation_items SET credit_tenths = credit_tenths * 10;
ALTER TABLE daily_runs RENAME COLUMN credit_cost TO credit_tenths;
UPDATE daily_runs SET credit_tenths = credit_tenths * 10;

-- No fixed credits per image any more: drop `creditCost` from every model's quality options.
UPDATE ai_models SET
  quality_options = (SELECT jsonb_agg(q - 'creditCost' ORDER BY i) FROM jsonb_array_elements(quality_options::jsonb) WITH ORDINALITY AS t(q, i)),
  updated_at = now()
WHERE quality_options::text LIKE '%creditCost%';
