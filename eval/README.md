# Quality evaluation

A fixed set of products × scenarios × models (`quality-set.json`) that shows whether a prompt change really makes images better. Two runs differ only in what you changed, and you compare them blind.

```powershell
# 1. Baseline: pin the preset versions you are replacing
pnpm quality:eval --label=baseline --pin=styles/realistic@1,styles/ugc@1
# 2. Candidate: the current seed data
pnpm quality:eval --label=candidate
# 3. Blind side-by-side sheet → open eval/runs/compare-baseline-vs-candidate.html
pnpm quality:compare --a=baseline --b=candidate
```

- `--dry-run` prints every prompt and the estimated cost and calls nothing. Run it first.
- A full run costs 8 products × 3 scenarios × 2 models = 48 images (about $3–5, see the model's `params.costs` in the Model Registry). Use `--only=serum,person` or `--models=…` for a quick check.
- Runs resume: generating again with the same label skips finished images (`--force` regenerates them).
- Testing an engine **code** change? Make the baseline from the previous commit (for example in a git worktree), with the same label rules.
- Product photos are optional. Put them in `products/<id>/` (cover first, sorted by file name) and they become product references, just like in the app. `products/` and `runs/` are git-ignored.
- `AI_FAKE_PROVIDERS=true` runs offline with placeholder images. That is only useful to test the script.
- `--set=runs/my-set.json` uses another set (path from `eval/`); put a set with real product data in `runs/` (git-ignored) and its photos in `products/<id>/`.
- `--looks` gives every product with photos a product look (the app's ProductLookWriter + text model, cached in the run's manifest) and the engine then sends that text plus only the cover. Compare a run with `--looks` against one without, same set. The manifest records `inputTokens`/`outputTokens` per case.

Score per case: product fidelity, real / TikTok feel, hands and anatomy, and overall. "Reveal" shows which run won. "Export votes" saves the result as JSON. Keep that file together with the engine version and pins (they are in the manifest).

## Copy evaluation (carousels and headlines)

The same idea for on-image **text**: a fixed set (`copy-set.json`: 8 products × nl/en × carousel plan and headline suggestions) through the real writers and text model, compared blind.

```powershell
# 1. Baseline: the previous writers (V1)
pnpm copy:eval --label=v1 --writer=v1
# 2. Candidate: what the app uses now (V2, with review + one rewrite)
pnpm copy:eval --label=v2
# 3. Blind sheet → open eval/runs/copy-compare-v1-vs-v2.html
pnpm copy:compare --a=v1 --b=v2
```

- `--dry-run` lists the cases and prints the first request. Text only: a full run is 32 cases and at most 64 text-model calls (the first text model, `gpt-6-luna`: a few cents). No images, no database.
- `--only` filters per dimension: `--only='matcha,nl'` = matcha in Dutch, both kinds. In PowerShell put the value in quotes, or the comma splits it.
- Runs resume like `quality:eval` (`--force` runs cases again). Results: `eval/runs/copy-<label>.json`.
- Testing a change to the principles or the checks? Make the baseline from the previous commit (git worktree), same as for engine changes.
- Score per case: carousel = hook (does slide 1 make you swipe), flow (each slide earns the next), concrete and believable, overall; headlines = hook, concrete and believable, overall. "Reveal" also shows the automatic review notes per side (scored with the CURRENT checks for both runs, lower is better) and how many calls each case took. The notes are a hint, the blind votes decide.

## Post text on faces and products (`posts:overlap`)

How often the text Ellie sets on a post slide lies on a face or the product, measured on slides that were really made (Studio posts and Daily Drops). Phase 0 of `docs/research/daily-image-quality-plan.md`.

```powershell
pnpm posts:overlap --dry-run --days=30
pnpm posts:overlap --label=before --days=30 --limit=100
```

- Per slide it measures the focus on the original, text-free image with the app's FocusFinder (first text model; a fraction of a cent per slide, cached in `runs/post-overlap-focus.json`, so later runs are free) and compares the text as it was stored with what the CURRENT layout (`postLayers`) sets on the same image. No images are generated and nothing is changed.
- Covered = text over more than 5% of a face or a normal-sized product (`COVER_LIMIT`). A product box larger than 30% of the image (clothing being worn, a product filling the frame) is counted apart with a 25% limit: text on a shirt under the chin is what creators do.
- Output: `runs/post-overlap-<label>.json` and an HTML sheet with the boxes drawn (red = face, blue = product, dashed = large product, yellow = text). The images are signed links: locally the sheet needs the storage emulator running.
- `--purpose=daily` or `content` limits the slides; `--days`, `--limit` the window.
