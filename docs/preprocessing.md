# Versioned image preprocessing

`retinagrade_ml.preprocessing` provides a shared deterministic path. It is not connected to training or inference execution yet. The `retinagrade.preprocessing.v1` identifier and SHA-256 configuration fingerprint must both be retained alongside any future checkpoint; changing input size, contrast, augmentation or weights changes the fingerprint. The normalization reference is torchvision `ResNet50_Weights.IMAGENET1K_V1` (RGB mean 0.485/0.456/0.406, standard deviation 0.229/0.224/0.225). No weights are downloaded. Aspect-preserving letterboxing replaces the weights' usual center crop to avoid discarding retinal edges, so this is not torchvision's complete pretrained transform.

Decode accepts still JPEG/PNG bytes up to 50 MiB, 12,000 pixels per side, and 40 million pixels, applies EXIF orientation, fully decodes, and converts to RGB. The crop heuristic uses a grayscale threshold of 12, largest connected component, at least 65% of each image dimension and 35% of area, center within 12% of each dimension, and 5% padding. It falls back to the full oriented image when these criteria are not met or when cropping would remove less than 2% of image area. This heuristic has only been inspected on synthetic images and must be reviewed on authorized images before use. Optional CLAHE on LAB luminance (clip limit 2, 8×8 tiles) is off by default.

The crop box is `[x0,y0,x1,y1]` with exclusive upper bounds in oriented-image pixels. Sizes are `[width,height]`; padding is `[left,top,right,bottom]`. `original_to_input` and `input_to_original` are 3×3 homogeneous transforms of **pixel-center** coordinates from the decoded original before EXIF orientation to the final input, and back. Bilinear resize uses OpenCV's half-pixel convention. Apply the inverse transform to overlay coordinates; mask letterbox padding using `padding` and `resized_size` before inverse mapping. If augmentation was used, apply its recorded rotation/flip transform to that mask first. Outside-crop and padded regions have no source information. These transforms do not establish spatial correctness of a future model explanation.

`inference_preprocess(bytes, config)` rejects augmentation. `training_preprocess(bytes, config, seed)` calls the same deterministic pipeline; when enabled, seeded horizontal/vertical flips and ±8° rotation are applied with a shrink factor to retain the full canvas. No random crop or color jitter is used. Pass the same non-augmentation configuration for validation and inference.

To inspect explicitly chosen local images, from the repository root:

```bash
uv run --project ml --locked python -m retinagrade_ml.inspect_preprocessing \
  --output ml/artifacts/inspection-v1 --size 224 ml/data/idrid/train-images/EXAMPLE.jpg
```

The output directory must not exist. Each sheet shows the oriented input with crop rectangle and the denormalized deterministic input; accompanying JSON contains the transformation metadata. Output is private and ignored under `ml/artifacts/`. Add `--contrast` only when inspecting that configured variant. Do not share private patient imagery or inspection output without authorization.

File validation and preprocessing do not establish that an image is retinal or clinically gradable. No diagnosis, model evaluation or trained checkpoint is provided.

Verification: 27 ML tests passed on Python 3.10, including deterministic parity, crop fallback, seeded augmentation and all eight EXIF orientation matrices; dependency compatibility passed. A synthetic inspection sheet was rendered and visually inspected. No authorized real retinal images were available for visual review. The suite emitted the existing Starlette/AnyIO deprecation warning.
