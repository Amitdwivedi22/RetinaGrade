# EfficientNet-B0 research training

The training CLI uses a frozen `retinagrade.dataset.v1` manifest and its **official-training image directory**. It checks training/validation file hashes and never opens test images. Do not choose settings from test results. IDRiD data and pretrained weights are not bundled. Obtain and validate IDRiD under its terms as described in [dataset preparation](idrid-preparation.md). A real run initializes `EfficientNet_B0_Weights.IMAGENET1K_V1`, which torchvision may download from its official source; configure an authorized local cache or network access before training. The five-class classifier is trained first, then the last configurable feature blocks are fine-tuned. Frozen feature blocks retain evaluation-mode batch normalization.

Example, after preparing a manifest:

```bash
uv run --project ml --locked retinagrade-train \
  --manifest ml/data/prepared-v1/manifest.json --train-images ml/data/idrid/train-images \
  --output ml/artifacts/run-v1 --model-version research-v1 --device cpu
```

The output directory must not already exist. Repeat the exact command with `--resume` to continue an interrupted run. Resume checks all training settings, the manifest hash and preprocessing fingerprint, and restores model, optimizer and Torch RNG state; only load trusted locally generated checkpoints. `--help` lists epoch counts, learning rates, batch size, unfreeze-block count, seed, patience, preprocessing size, augmentation, contrast and device options. `--device auto` uses CUDA if available; deterministic algorithms may reject unsupported CUDA operations. Identical reproducibility across machines and library versions is not guaranteed.

Training uses inverse-frequency class-weighted cross-entropy from the training partition. All five training classes are required. Loss is the mean of per-sample weighted losses; macro F1 uses all five labels with zero-division set to zero. Quadratic weighted kappa can be unavailable for a degenerate validation set. The first highest validation macro F1 wins ties. All head epochs run; patience resets at the fine-tune boundary and early stopping applies during fine-tuning. Test data is excluded from model selection. Logs are stored in the checkpoint history; no accuracy target is asserted.

`best.pt` and `last.pt` include training state. `weights.pt` contains the best model's state dictionary; `metadata.json` records architecture, source weights, class mapping, preprocessing, training settings, manifest hash, model version and weight/checkpoint checksums. Checkpoint integrity hashes are provenance, not authentication. Output files contain research results and remain private and gitignored. The deterministic preprocessing uses EfficientNet V1 normalization but retains the project's aspect-preserving crop/letterbox pipeline instead of the torchvision center crop; validate it on authorized retinal data before model use.

To exercise the pipeline without dataset access or downloads:

```bash
uv run --project ml --locked retinagrade-train --smoke --output ml/artifacts/synthetic-smoke \
  --head-epochs 1 --finetune-epochs 1 --size 64 --batch-size 5
```

Smoke mode uses synthetic images and random weights, labels outputs `synthetic_smoke`, and is not a trained medical model. No model readiness or inference service is enabled by this command.

Verification on 30 October 2026 used random synthetic images and randomly initialized weights only. The smoke run exercised head training, fine-tuning, best/last checkpoint writes, export checksums, and CPU interruption/resume equivalence; all 29 ML tests passed and dependency compatibility checks passed. No authorized IDRiD data or pretrained checkpoint was available in this workspace, so no real training or validation metrics are reported. The test suite emitted the existing Starlette/AnyIO deprecation warning.
