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
- A full run costs 8 products × 3 scenarios × 2 models = 48 images (about $3–5, see `costPerImageUsd` in the Model Registry). Use `--only=serum,person` or `--models=…` for a quick check.
- Runs resume: generating again with the same label skips finished images (`--force` regenerates them).
- Testing an engine **code** change? Make the baseline from the previous commit (for example in a git worktree), with the same label rules.
- Product photos are optional. Put them in `products/<id>/` (cover first, sorted by file name) and they become product references, just like in the app. `products/` and `runs/` are git-ignored.
- `AI_FAKE_PROVIDERS=true` runs offline with placeholder images. That is only useful to test the script.

Score per case: product fidelity, real / TikTok feel, hands and anatomy, and overall. "Reveal" shows which run won. "Export votes" saves the result as JSON. Keep that file together with the engine version and pins (they are in the manifest).
