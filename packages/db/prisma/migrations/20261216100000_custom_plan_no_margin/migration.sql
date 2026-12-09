-- Custom plans: the real AI cost (tokens) + 5% for hosting, excl. VAT. No margin per customer any
-- more (user decision 2026-12-09). Finished charges (captured / released) keep their price and their
-- recorded margin: they are history and may already be invoiced.

-- Charges still running drop their margin now, so they settle at cost + 5% like every new one.
UPDATE usage_charges
SET price_micros = ROUND(price_micros / (1 + margin_bps / 10000.0)), margin_bps = 0
WHERE status = 'held' AND margin_bps > 0;

ALTER TABLE usage_charges ALTER COLUMN margin_bps SET DEFAULT 0;
ALTER TABLE custom_plans DROP COLUMN margin_bps;
