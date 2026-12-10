# Credit pricing: costs, margin and credit value (Dec 2026)

## Assumptions
| | |
|---|---|
| Exchange rate | $1 = €0.90 |
| Plan prices | incl. 21% VAT (NL consumer); net = price / 1.21 |
| Stripe | 1.5% + €0.25 per payment (EU cards) + 0.7% Stripe Billing |
| Overhead per image | +5% (uncertain retries, storage, thumbnails) |
| Cloud (fixed) | ≈ €100 / month (Cloud Run worker, Redis, Cloud SQL) |
| Usage | conservative: every credit gets used |
| Target gross margin | ≥ 65% on the cheapest credit (Business) |

## API cost per image (direct; batch = half)
Official per-token prices (Dec 2026) × tokens measured per image in our own runs (`generation_attempts`).

| Model | Official price per 1M tokens (input / image output) | Measured tokens (input / output) | USD per image | EUR incl. overhead |
|---|---|---|---|---|
| Gemini 3.1 Flash Image | $0.50 / $60 | ≈ 940 / 1,492 | $0.090 | €0.085 |
| Gemini 3 Pro Image | $2.00 / $120 | ≈ 910 / 1,456 | $0.177 | €0.167 |
| GPT Image 2.5 Flare | text $5, image $8 / $30 (batch $2.50, $4 / $15) | ≈ 3,000 / 556 (3:4, ≈ 2K) | $0.038 | €0.036 |
| GPT Image 2 | same as Flare | not measured yet | $0.070 (estimate) | €0.066 |

Since migration `20261215090000_model_token_costs` (user decision 2026-12-09) there is no fixed price per image: every AI call is priced from its real tokens × the model's `params.costs` (text $5 / image $8 / output $30 per 1M for the OpenAI image models, batch half) and recorded in `ai_calls`. The per-image figures above are history. Measured 2026-12-09 (1K sizes + product looks, 88 images): ≈ 1,015 input + 245 output tokens ≈ $0.015 per image; the model's typical call is set to 1,100 / 250.

Sources: [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing), [OpenAI API pricing](https://developers.openai.com/api/docs/pricing).
Notes: Google's per-image figures assume 1,120 output tokens at 1K; we measure ~1,450–1,500, so we use the measured count.
Google's page shows no Batch column for these two image models; the adapter uses the Gemini Batch API at half price —
check the first real batch invoice. GPT Image 2 (deprecated) keeps its estimate until we measure its tokens; it is
probably close to Flare. Flare is confirmed by the OpenAI dashboard for 2026-12-07: $2.80 for 40,889 output + 222,983 input tokens (≈ 74 images) = $0.038 each (migration `20261212170000_flare_cost_038`). Measured at ≈ 2K (1536×2048); images are ≈ 1K since `20261212160000_gpt_image_1k_sizes`, so re-measure: output tokens drop, input (reference photos) stays.

### Older estimates
| Model | USD | EUR incl. overhead |
|---|---|---|
| Gemini 3 Pro, 4K | $0.270 | €0.255 |
| GPT Image 2, medium | $0.070 | €0.066 |
| OpenAI high | $0.250 | €0.236 |

Gemini: measured ~1,450–1,500 output tokens/image (official 1,120). Flare: measured 556 output + ~3,000 input tokens at $30 / ≈ $7 per 1M ≈ $0.038 (OpenAI dashboard 2026-12-07). Was estimated at $0.050, then $0.034 (migrations `20261207110000_flare_cost_price`, `20261212170000_flare_cost_038`); the Flare credit prices below were set with that estimate, so its real margin is higher.

## What one credit is worth
| Plan | Price | Net after VAT + Stripe | Old: credits | Old: net €/credit | New: credits | New: net €/credit |
|---|---|---|---|---|---|---|
| Starter | €19 | €15.03 | 200 | €0.0752 | 1,900 | €0.0079 |
| Pro | €49 | €39.17 | 600 | €0.0653 | 5,500 | €0.0071 |
| Business | €129 | €103.52 | 2,000 | €0.0518 | 16,000 | €0.0065 |

New scale: 1 credit ≈ 1 cent (Starter), with volume discount (Pro −11%, Business −19%).

## Credits per image and gross margin
| Model | Old credits | Old margin (Starter / Business) | New credits (direct) | New credits (batch) | New margin (Starter / Business) |
|---|---|---|---|---|---|
| Gemini 3.1 Flash, 1K | 2 | 43% / 18% | 40 | 20 | 73% / 67% |
| Gemini 3 Pro, 1K | 3 | 27% / **−6%** | 75 | 40 | 72% / 66% |
| Gemini 3 Pro, 4K | 6 | 43% / 18% | 120 | 60 | 73% / 67% |
| GPT Image 2.5 Flare | 3 | 79% / 70% | 20 | 10 | 70% / 63% |
| GPT Image 2 | 3 | 71% / 57% | 30 | 15 | 72% / 66% |
| OpenAI high | 8 | 61% / 43% | 100 | 50 | 70% / 63% |

Rule: credits = API cost × 1.05 / (1 − 0.65) / Business net €/credit, rounded to a round number.

## Images per plan (direct)
| Plan | Flash old → new | Pro 1K old → new | Flare old → new | GPT Image 2 old → new |
|---|---|---|---|---|
| Starter | 100 → 47 | 66 → 25 | 66 → 95 | 66 → 63 |
| Pro | 300 → 137 | 200 → 73 | 200 → 275 | 200 → 183 |
| Business | 1,000 → 400 | 666 → 213 | 666 → 800 | 666 → 533 |

## Fixed costs
Contribution per subscriber at full usage (Flash, new scale): Starter €11, Pro €27, Business €70.
Cloud ≈ €100/month is covered by ~10 Starter or ~2 Business subscribers.

## Proposal per plan (full usage of all credits, one model)
| | Free (once) | Starter | Pro | Business |
|---|---|---|---|---|
| Price incl. VAT | €0 | €19 | €49 | €129 |
| VAT / Stripe | – | €3.30 / €0.67 | €8.50 / €1.33 | €22.39 / €3.09 |
| Net revenue | – | €15.03 | €39.17 | €103.52 |
| Credits | 300 | 1,900 | 5,500 | 16,000 |
| Price per credit | – | 1.00 ct | 0.89 ct | 0.81 ct |
| Flare images | 15 | 95 | 275 | 800 |
| Gemini Flash images | 7 | 47 | 137 | 400 |
| Gemini Pro 1K images | 4 | 25 | 73 | 213 |
| Max API cost | ≈ €0.71 | ≈ €4.49 | ≈ €12.99 | ≈ €37.80 |
| Min profit (before cloud) | −€0.71 | €10.55 (70%) | €26.17 (67%) | €65.72 (63%) |
| Max profit (before cloud) | – | €11.21 (75%) | €27.69 (71%) | €69.59 (67%) |

Carousel (3 slides): Flare 60, GPT Image 2 90, Gemini Flash 120, Gemini Pro 1K 225 credits.
Free credits never expire; 300 = e.g. one avatar portrait (40) + a few Flare images or one carousel.
Existing balances (only the admin account today): multiply by 10 once when switching.

## Custom plan (pay-as-you-go at cost, Dec 2026)
Assigned per user by an admin. No credits: every image is billed at its own tokens,
`price = real token cost (USD, batch rates) × USD_EUR_RATE (0.90) × 1.05 for hosting`, excl. VAT
(user decision 2026-12-09: no margin per customer any more; migration `20261216100000_custom_plan_no_margin`).
The hold is the up-front estimate (recent average + 20%); capture bills the real cost, never more than the hold.
Charges finished before 2026-12-09 keep the price and margin they were billed with; Admin → Users →
"Overcharged since Dec 8" compares them, read-only, with tokens + 5%.
Failed images are never billed; uncertain retries are billed once; revisions are billed like any image (free for credit
users). One Stripe invoice per month for the previous UTC month (< €0.50 carries over); optional monthly cap in €.
Not passed on: Stripe fees (≈ 1.5% + €0.25 per invoice) and the free text-model calls (≈ €0.001–0.01 each).
The page says: "You pay the real AI cost plus 5% for hosting."

## Since 2026-12-09: credits from tokens (phases 1–5)
The per-image credit prices above are history. Now:

1. **Every AI call is priced from its tokens** (`ai_calls`, model `params.costs` per 1M tokens, batch rates for batch).
   No token counts → the 7-day average of like calls → else the model's typical call; marked `estimated`.
2. **Hold = estimate**: average of the last 7 days' like images × 1.2 (else the typical call × 1.2).
   Capture = the real cost, never more than the hold; the rest goes back.
3. **Credits = cost in € / credit value**, rounded UP to a tenth (`creditsForCost`). Credit value is admin-editable
   (Admin → Plans); set to **€0.0043** (user decision 2026-12-09). Plan prices and plan credits were not changed;
   existing balances stayed (stored ×10 as tenths).

| Plan | Net €/credit | Margin at €0.0043 (credit value × 1.05 / net per credit) |
|---|---|---|
| Starter (€19, 1,900) | €0.0079 | 42.9% |
| Pro (€49, 5,500) | €0.0071 | 36.6% |
| Business (€129, 16,000) | €0.0065 | 30.2% |

Every plan stays ≥ 30% (`MIN_PLAN_MARGIN`) whatever model or image size, because credits follow the cost.
Example: a Flare image at ≈ 1,015 input + 245 output tokens ≈ $0.015 → €0.0135 → **3.2 credits** (hold ≈ 3.8–4.1).

### Where to check it
- **Account → Usage per day**: images, credits or €, tokens in / out, per kind and per model; ≈ marks amounts
  that include images priced at an estimate.
- **Admin → Margin**: per customer per UTC day, real cost (all calls incl. text and voice, + 5%) against what the use
  brought in (credits × net € per credit of the customer's current paid plan; custom plans: their charges). Red below
  30%. Starter credits and credits without a paid plan count as €0 (so those days are red); custom plans are never
  red (cost + 5% by design).
