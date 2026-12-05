# Revisions (regenerate / adjust) and margin review (Dec 2026)

Builds on docs/research/credit-pricing.md (same assumptions: $1 = €0.90, 21% VAT, Stripe 1.5% + €0.25 + 0.7%,
+5% overhead per image, every credit used).

## 1. Current gross margin per image
Margin = 1 − provider cost / (credits × net €/credit). Net €/credit: Starter €0.00791, Pro €0.00712, Business €0.00647.

| Model (credits) | Cost/image | Starter | Pro | Business |
|---|---|---|---|---|
| GPT Image 2.5 Flare std (20) | €0.047 | 70% | 67% | 63% |
| Gemini Flash (40) | €0.085 | 73% | 70% | 67% |
| GPT Image 2 (30) | €0.066 | 72% | 69% | 66% |
| Gemini Pro 1K (75) | €0.165 | 72% | 69% | 66% |
| Gemini Pro 4K (120) | €0.255 | 73% | 70% | 67% |
| Flare / OpenAI high (100) | €0.236 | 70% | 67% | 63% |

Per plan at full use: Starter €10.55–11.04 profit (70–73%), Pro €26.17–27.52 (67–70%), Business €65.72–69.50 (63–67%),
before ≈ €100/month cloud. Not counted (small): free text-model calls (carousel plan, brand detection, headlines,
voice transcription; roughly €0.001–0.01 each) and the 300 free signup credits (≈ €0.71 max per signup).
Unused credits (breakage) push the real margin higher than this table.

## 2. What free revisions do to the margin
A free revision costs us one extra provider call. With `x` = free revisions per paid image:

| Model | Plan | x = 0 | x = 0.25 | x = 0.5 | x = 1 (worst case: every image revised once) |
|---|---|---|---|---|---|
| Flare std | Starter | 70% | 63% | 55% | 40% |
| Flare std | Business | 63% | 54% | 45% | 27% |
| Gemini Flash | Starter | 73% | 66% | 60% | 46% |
| Gemini Flash | Business | 67% | 59% | 51% | 34% |

Edits send the original image as input: a few hundred to ~1,500 extra input tokens (≈ $0.001–0.01), inside the 5% overhead
for Gemini, slightly above it for Flare. Measure with GenerationAttempt.estimatedCostUsd once live.

## 3. Decision (5 Dec 2026)
- **Batch delivery for bulk and carousels**: the user picks *Economy* (provider batch API, default there) or
  *Fast* (direct). Economy costs half the credits (rounded up: Flare 10, GPT Image 2 15, Flash 20, Gemini Pro 38);
  the providers charge us half too, so the per-image margin is unchanged. Up to 24 h (usually minutes).
- **3 free revisions per image** (regenerate or adjust, counted over the image's whole chain of versions;
  failed/cancelled ones don't count), then none. No monthly cap. Revisions are always direct (the user waits),
  so they cost us the FULL direct price, also for a batch image.

## 4. Margin with these rules
Average number of revisions per image `e` = 0 / 0.5 / 1 / 3 (3 = every image fully adjusted).

| Model | Delivery (credits) | Starter | Pro | Business |
|---|---|---|---|---|
| Flare | direct (20) | 70 / 55 / 40 / −19% | 67 / 50 / 34 / −33% | 63 / 45 / 27 / −46% |
| Flare | batch (10) | 70 / 40 / 10 / −109% | 67 / 34 / 0 / −132% | 63 / 27 / −10 / −156% |
| Gemini Flash | direct (40) | 73 / 60 / 46 / −8% | 70 / 55 / 40 / −19% | 67 / 51 / 34 / −31% |
| Gemini Flash | batch (20) | 73 / 46 / 19 / −88% | 70 / 40 / 10 / −109% | 67 / 34 / 1 / −130% |
| GPT Image 2 | direct (30) | 72 / 58 / 44 / −11% | 69 / 54 / 38 / −24% | 66 / 49 / 32 / −36% |
| Gemini Pro | batch (38) | 72 / 45 / 17 / −93% | 69 / 39 / 8 / −114% | 66 / 33 / −1 / −135% |

Reading: the free revisions are paid from the margin. Direct images stay profitable up to ~1 revision per image
on average; batch images are break-even around 1 revision per image (a direct revision costs twice the batch
image). Watch the real revision rate (`generation_items.revision_mode`, admin cost report) after launch; levers if
it runs high: fewer free revisions for batch images, revisions through batch too, or a monthly cap.

## 5. Implementation (as built)
- Batch: `delivery` on bulk/carousel input and on jobs/items; `creditCostFor(model, quality, delivery)` (models
  contracts) halves the price. The worker submits ONE provider batch per item (`ProviderAdapter.submitBatch`:
  OpenAI Batch API with `/v1/images/edits|generations`, Gemini `batches.create` with an inlined request) and polls it
  through the outbox (`pollBatch`, 15 s → 1 min → 5 min). A batch that didn't run (expired/unavailable, or > 25 h)
  is retried as a DIRECT call, so the user still gets the image (we pay the difference).
- Revisions: `POST /api/generations/items/:itemId/revisions` `{ mode: 'regenerate' | 'adjust', instruction?, selfConsent? }`
  creates a free (0 credit) item IN THE SAME JOB (`revisionOfItemId`, `revisionRootId`), so progress events and views
  need no new plumbing; the limit is checked under a row lock on the root item. Views show revisions as `versions`
  of the original item with `revisionsLeft`.
- Adjust: reference role `EDIT_SOURCE` (only models with capability `editing`; all four image models have it) +
  `PromptBuilder.revise` (prompt-engine `domain/revision.ts`): edit the first image, change only the instruction,
  keep the rest; product/person references kept after it. Regenerate = the stored PromptSpec again.
- UI: "Adjust" on every Studio result (single, carousel slides, and the bulk image dialog), text or voice
  instruction, version switcher (Original · 2 · 3 · 4). Not in Media detail yet.
