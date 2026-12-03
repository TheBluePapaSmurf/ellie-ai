-- Credit pricing v2 (docs/research/credit-pricing.md): 1 credit ≈ 1 euro cent, credits per image
-- follow each model's real provider cost. Seeds never overwrite existing rows, so existing data is
-- moved to the new scale here. Rows that don't exist yet (fresh databases) come from the seeds.

-- 1) Balances ×10 so nobody loses value; the ledger records the change (one ADJUST per account).
INSERT INTO credit_transactions (id, user_id, type, amount, reference_id, idempotency_key, note, created_at)
SELECT gen_random_uuid(), user_id, 'ADJUST', balance * 9, NULL, 'credit-scale-x10:' || user_id, 'Credit pricing v2: balance ×10', now()
FROM credit_accounts
WHERE balance > 0;

UPDATE credit_reservations SET amount = amount * 10 WHERE status = 'held';
UPDATE credit_accounts
SET balance = balance * 10, reserved = reserved * 10, subscription_remaining = subscription_remaining * 10, updated_at = now();

-- 2) Plan credits.
UPDATE billing_plans SET monthly_credits = 1900, updated_at = now() WHERE key = 'starter';
UPDATE billing_plans SET monthly_credits = 5500, updated_at = now() WHERE key = 'pro';
UPDATE billing_plans SET monthly_credits = 16000, updated_at = now() WHERE key = 'business';

-- 3) Credits per image and estimated provider cost per model.
UPDATE ai_models SET
  quality_options = (SELECT jsonb_agg(CASE q->>'key' WHEN 'standard' THEN jsonb_set(q, '{creditCost}', '40') ELSE q END ORDER BY i) FROM jsonb_array_elements(quality_options::jsonb) WITH ORDINALITY AS t(q, i)),
  params = jsonb_set(params::jsonb, '{costPerImageUsd}', '0.09'),
  updated_at = now()
WHERE key = 'google-gemini-3-1-flash-image';

UPDATE ai_models SET
  quality_options = (SELECT jsonb_agg(CASE q->>'key' WHEN 'standard' THEN jsonb_set(q, '{creditCost}', '75') WHEN 'high' THEN jsonb_set(q, '{creditCost}', '120') ELSE q END ORDER BY i) FROM jsonb_array_elements(quality_options::jsonb) WITH ORDINALITY AS t(q, i)),
  params = jsonb_set(params::jsonb, '{costPerImageUsd}', '0.175'),
  updated_at = now()
WHERE key = 'google-gemini-3-pro-image';

UPDATE ai_models SET
  quality_options = (SELECT jsonb_agg(CASE q->>'key' WHEN 'standard' THEN jsonb_set(q, '{creditCost}', '30') WHEN 'high' THEN jsonb_set(q, '{creditCost}', '100') ELSE q END ORDER BY i) FROM jsonb_array_elements(quality_options::jsonb) WITH ORDINALITY AS t(q, i)),
  params = jsonb_set(params::jsonb, '{costPerImageUsd}', '0.07'),
  updated_at = now()
WHERE key = 'openai-gpt-image-2';

UPDATE ai_models SET
  quality_options = (SELECT jsonb_agg(CASE q->>'key' WHEN 'standard' THEN jsonb_set(q, '{creditCost}', '20') WHEN 'high' THEN jsonb_set(q, '{creditCost}', '100') ELSE q END ORDER BY i) FROM jsonb_array_elements(quality_options::jsonb) WITH ORDINALITY AS t(q, i)),
  params = jsonb_set(params::jsonb, '{costPerImageUsd}', '0.05'),
  updated_at = now()
WHERE key = 'openai-gpt-image-2-5-flare';
