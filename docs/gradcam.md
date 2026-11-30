# Offline EfficientNet-B0 Grad-CAM

No real trained checkpoint is installed. This module is runnable for the RetinaGrade training checkpoint format; its verification used real autograd gradients of test-only synthetic/random models. Those checks are not lesion explanations or evidence of clinical correctness.

The target is `model.features[8][0]` (`features.8.0`), the final EfficientNet-B0 convolution before batch normalization and SiLU, as provided by torchvision 0.20.1. Grad-CAM spatially averages the predicted logit's gradients with respect to that convolution's activations, uses those weights to combine activation channels, applies ReLU and normalizes. It does not use probability gradients or a decorative template. See the [Grad-CAM paper](https://arxiv.org/abs/1610.02391).

The classifier first runs separately. The explanation forward and `torch.autograd.grad` run inside `torch.enable_grad`, with a fresh gradient-enabled input so frozen model parameters are supported. No inference/no-grad context surrounds explanation computation. A caller's active `inference_mode` is reported as `EXPLANATION_GRADIENT_CONTEXT`; an outer `no_grad` is overridden for explanation. Temporary hooks are removed in `finally`, activation references are cleared, parameter gradients are not accumulated, and returned artifacts are detached CPU arrays. Individual module training flags are restored after the call. Callers should serialize access to a shared model; model mode and temporary hooks are not a concurrent execution API.

From the repository root, using a trusted local `best.pt` from a real training run:

```bash
sha256sum ml/artifacts/run-v1/best.pt
uv run --project ml --locked python -m retinagrade_ml.gradcam \
  --checkpoint ml/artifacts/run-v1/best.pt --checkpoint-sha256 CHECKSUM \
  --image ml/data/idrid/train-images/EXAMPLE.jpg --output ml/artifacts/gradcam-example
```

The new output directory contains `result.json` and, if explanation succeeds, `heatmap.png`, `valid-mask.png` and `overlay.png`. Class mapping, preprocessing version and fingerprint are verified; synthetic smoke checkpoints are rejected. Classification probabilities remain uncalibrated. The checkpoint checksum identifies expected bytes but is not authentication of a downloaded checkpoint.

Artifacts use original, **pre-EXIF-orientation** pixel dimensions. They contain no EXIF orientation tag. Letterbox padding is masked before warping with the recorded `input_to_original` transform. The validity mask identifies supported image regions; pixels outside that mask retain the original RGB values in the overlay. Consumers displaying an independently auto-oriented original must apply the same orientation to both original and overlay, or show the metadata-free original in raw coordinates. Geometric alignment is separate from the coarse spatial resolution of Grad-CAM.

## Failure policy for later integration

A failed classifier raises an error and produces no successful result. Once classification succeeds, explanation failures leave its grade and probabilities intact, with `explanation: null` and a sanitized explanation failure code. Missing layers/gradients, unsupported gradient contexts, changed predictions on the second pass, non-finite tensors/maps, and zero or constant maps are explicit failures; no fallback heatmap is fabricated. The offline command records the outcome even when no explanation is available. Service integration must preserve this separation and must not convert an explanation-only failure into a false classification failure or attach an old artifact.

Grad-CAM highlights regions influential to the model's predicted class. It does not establish lesion identity, lesion boundaries, clinical gradability or clinical correctness. No model/service activation is part of this module.

Verification on Python 3.10: all 49 ML tests passed, followed by a focused 15-case Grad-CAM rerun after adjusting overlay opacity to follow heat intensity. Tests include frozen parameters, real gradient computation, all eight EXIF orientations, crop/letterbox masking, prediction/explanation separation, exception cleanup and repeated calls. Weak references to outputs of both a synthetic model and the real EfficientNet architecture were released; hook counts returned to baseline. A 30-call synthetic-model test kept traced Python memory growth below 2 MB after warm-up. This is not a native-memory leak proof or a CUDA allocator benchmark. CUDA was unavailable. A synthetic gradient overlay was visually inspected; no real trained checkpoint or authorized retinal image was available. Existing dependency deprecation warnings remain.
