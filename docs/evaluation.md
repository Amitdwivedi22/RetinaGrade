# Offline model evaluation

No real trained checkpoint is installed. The repository [model card](model-card.md) records unavailable results. Evaluation requires a trusted `best.pt` training checkpoint and the exact frozen manifest used during training, plus locally authorized images. Test data is never used to fit settings.

First inspect the checkpoint checksum (also stored in training export metadata), then run validation:

```bash
sha256sum ml/artifacts/run-v1/best.pt
uv run --project ml --locked retinagrade-evaluate --stage validation \
  --checkpoint ml/artifacts/run-v1/best.pt --checkpoint-sha256 CHECKSUM \
  --manifest ml/data/prepared-v1/manifest.json --images ml/data/idrid/train-images \
  --output ml/artifacts/eval-validation --temperature-scaling
```

Remove `--temperature-scaling` to retain raw probabilities. This fits a single temperature in `[exp(-3),exp(3)]` on validation negative log likelihood; no threshold tuning is performed. Grade selection is argmax, with lowest-index ties. Freeze the output settings before test evaluation, then run:

```bash
uv run --project ml --locked retinagrade-evaluate --stage test \
  --checkpoint ml/artifacts/run-v1/best.pt --checkpoint-sha256 CHECKSUM \
  --manifest ml/data/prepared-v1/manifest.json --images ml/data/idrid/test-images \
  --frozen-settings ml/artifacts/eval-validation/frozen-settings.json \
  --output ml/artifacts/eval-test
```

Every output directory must be new. Checkpoint, manifest, class mapping and preprocessing mismatches fail; synthetic smoke checkpoints are rejected. The frozen settings file is a trusted local research artifact, not a cryptographically authenticated authorization token. Do not edit it after inspecting test results or rerun test evaluation to choose settings.

`results.json`, `predictions.csv`, `misclassifications.csv`, confusion/reliability plots and `model-card.md` contain the results. Add `--review-images` to write a private contact sheet of at most 20 errors in manifest order. Images and identifiers remain private; put outputs under ignored `ml/artifacts/`. Raw and temperature-scaled probabilities are both retained. No inference API calibration contract is changed.

Undefined precision/recall/F1 and kappa are null with reasons. Macro F1 is explicitly five-class, with undefined F1 scores zero-filled to match training selection. Confusion matrices always contain all five labels. Multiclass Brier score is the mean sum of squared errors across five probabilities (range 0–2); log loss is clipped at 1e-15. Ten-bin top-label ECE/reliability are descriptive and sensitive to sample size and binning, not proof of calibrated clinical risk.

Uncertainty uses seeded 95% percentile bootstrap intervals (default 1,000; configure during validation with `--bootstrap` and `--seed`). Complete group IDs trigger cluster resampling; otherwise image independence is assumed and patient correlation is unaccounted for. Valid replicate counts are reported, and intervals are null for insufficient independent units. These intervals condition on the checkpoint and fitted temperature; they do not include training variability, model-selection uncertainty or deployment shift. Calibration results on the validation examples used for fitting are optimistic.

Verification: 34 ML tests passed on Python 3.10 using synthetic fixtures, including end-to-end settings freezing and test evaluation with a test-only model, known metrics, absent classes, undefined kappa, calibration, bootstrap determinism, checksums, and split leakage. Synthetic confusion and reliability plots were visually inspected. No real checkpoint or held-out IDRiD evaluation was performed. Starlette/AnyIO and Matplotlib/Pyparsing emitted deprecation warnings.
