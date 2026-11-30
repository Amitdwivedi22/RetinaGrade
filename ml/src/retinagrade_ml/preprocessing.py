"""Deterministic preprocessing and reversible geometric provenance; not a grader."""
import hashlib
import io
import json
import warnings
from dataclasses import dataclass, asdict
from typing import Literal

import cv2
import numpy as np
import torch
from PIL import Image, ImageOps, UnidentifiedImageError
from torchvision.models import ResNet50_Weights, EfficientNet_B0_Weights
from torchvision.transforms import functional as TF

VERSION = "retinagrade.preprocessing.v1"
MAX_BYTES = 50 * 1024 * 1024
MAX_PIXELS = 40_000_000
MAX_DIMENSION = 12000


@dataclass(frozen=True)
class PreprocessConfig:
    size: int = 224
    contrast: bool = False
    augment: bool = False
    weights: Literal["ResNet50_Weights.IMAGENET1K_V1", "EfficientNet_B0_Weights.IMAGENET1K_V1"] = "ResNet50_Weights.IMAGENET1K_V1"

    def __post_init__(self):
        if type(self.size) is not int or not 32 <= self.size <= 1024:
            raise ValueError("size must be an integer from 32 to 1024")
        if type(self.contrast) is not bool or type(self.augment) is not bool or self.weights not in {"ResNet50_Weights.IMAGENET1K_V1", "EfficientNet_B0_Weights.IMAGENET1K_V1"}:
            raise ValueError("invalid preprocessing configuration")

    @property
    def fingerprint(self):
        value = {"algorithm": VERSION, **asdict(self)}
        return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def _orientation_matrix(orientation, width, height):
    # Pixel-center coordinates, matching Pillow's EXIF transpose.
    w, h = width - 1, height - 1
    return np.array({1: [[1,0,0],[0,1,0],[0,0,1]], 2: [[-1,0,w],[0,1,0],[0,0,1]],
      3: [[-1,0,w],[0,-1,h],[0,0,1]], 4: [[1,0,0],[0,-1,h],[0,0,1]],
      5: [[0,1,0],[1,0,0],[0,0,1]], 6: [[0,-1,h],[1,0,0],[0,0,1]],
      7: [[0,-1,h],[-1,0,w],[0,0,1]], 8: [[0,1,0],[-1,0,w],[0,0,1]]}[orientation], dtype=np.float64)


def decode_image(data: bytes):
    if not isinstance(data, bytes) or not data or len(data) > MAX_BYTES:
        raise ValueError("Invalid image bytes")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as source:
                if source.format not in {"JPEG", "PNG"} or getattr(source, "n_frames", 1) != 1:
                    raise ValueError("Unsupported image")
                width, height = source.size
                if min(width, height) < 1 or max(width, height) > MAX_DIMENSION or width * height > MAX_PIXELS:
                    raise ValueError("Image dimensions exceed limits")
                orientation = source.getexif().get(274, 1)
                if orientation not in range(1, 9):
                    raise ValueError("Invalid orientation")
                source.load()
                rgb = ImageOps.exif_transpose(source).convert("RGB")
                return np.asarray(rgb).copy(), (width, height), orientation
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError, Image.DecompressionBombWarning, SyntaxError) as exc:
        raise ValueError("Image could not be decoded") from exc


def _crop_box(rgb):
    h, w = rgb.shape[:2]
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    mask = (gray > 12).astype(np.uint8)
    count, _, stats, _ = cv2.connectedComponentsWithStats(mask, 8)
    if count < 2:
        return (0, 0, w, h), True
    idx = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    x, y, bw, bh, area = (int(v) for v in stats[idx])
    if bw < .65*w or bh < .65*h or area < .35*w*h or abs((x+bw/2)-w/2) > .12*w or abs((y+bh/2)-h/2) > .12*h:
        return (0, 0, w, h), True
    pad = max(2, int(round(.05 * max(bw, bh))))
    x0, y0, x1, y1 = max(0, x-pad), max(0, y-pad), min(w, x+bw+pad), min(h, y+bh+pad)
    if (x1-x0)*(y1-y0) >= .98*w*h:
        return (0, 0, w, h), True
    return (x0, y0, x1, y1), False


def deterministic(data: bytes, config: PreprocessConfig = PreprocessConfig()):
    rgb, original, orientation = decode_image(data)
    h, w = rgb.shape[:2]
    box, fallback = _crop_box(rgb)
    x0, y0, x1, y1 = box
    crop = rgb[y0:y1, x0:x1].copy()
    if config.contrast:
        lab = cv2.cvtColor(crop, cv2.COLOR_RGB2LAB)
        lab[:, :, 0] = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(lab[:, :, 0])
        crop = cv2.cvtColor(lab, cv2.COLOR_LAB2RGB)
    ch, cw = crop.shape[:2]
    scale = min(config.size / cw, config.size / ch)
    nw, nh = max(1, round(cw*scale)), max(1, round(ch*scale))
    left, top = (config.size-nw)//2, (config.size-nh)//2
    canvas = np.zeros((config.size, config.size, 3), dtype=np.uint8)
    canvas[top:top+nh, left:left+nw] = cv2.resize(crop, (nw, nh), interpolation=cv2.INTER_LINEAR)
    sx, sy = nw/cw, nh/ch
    # OpenCV resize uses pixel centers: dst = (src + 0.5)*scale - 0.5.
    crop_to_input = np.array([[sx,0,left - sx*x0 + (sx-1)/2], [0,sy,top - sy*y0 + (sy-1)/2], [0,0,1]], dtype=np.float64)
    forward = crop_to_input @ _orientation_matrix(orientation, *original)
    preset = (EfficientNet_B0_Weights.IMAGENET1K_V1 if config.weights.startswith("EfficientNet") else ResNet50_Weights.IMAGENET1K_V1).transforms()
    tensor = TF.normalize(TF.to_tensor(canvas), preset.mean, preset.std)
    metadata = {"version": VERSION, "config_fingerprint": config.fingerprint, "config": asdict(config),
      "original_size": list(original), "orientation": orientation, "oriented_size": [w,h], "crop_box": list(box),
      "crop_fallback": fallback, "resized_size": [nw,nh], "padding": [left,top,config.size-nw-left,config.size-nh-top],
      "original_to_input": forward.tolist(), "input_to_original": np.linalg.inv(forward).tolist(), "augmentation": None}
    return tensor, metadata


def inference_preprocess(data: bytes, config: PreprocessConfig = PreprocessConfig()):
    if config.augment:
        raise ValueError("Inference augmentation is not permitted")
    return deterministic(data, config)


def training_preprocess(data: bytes, config: PreprocessConfig = PreprocessConfig(), seed: int | None = None):
    tensor, metadata = deterministic(data, config)
    if not config.augment:
        return tensor, metadata
    if seed is None:
        raise ValueError("An explicit seed is required for augmentation")
    rng = np.random.default_rng(seed)
    horizontal, vertical, angle = bool(rng.integers(2)), bool(rng.integers(2)), float(rng.uniform(-8, 8))
    size = config.size
    # Shrink before rotation to retain every original canvas corner.
    scale = 1 / (abs(np.cos(np.deg2rad(angle))) + abs(np.sin(np.deg2rad(angle))))
    rot = np.vstack([cv2.getRotationMatrix2D(((size-1)/2, (size-1)/2), angle, scale), [0,0,1]])
    flip = np.array([[-1 if horizontal else 1,0,size-1 if horizontal else 0], [0,-1 if vertical else 1,size-1 if vertical else 0], [0,0,1]], dtype=np.float64)
    transform = rot @ flip
    array = tensor.permute(1,2,0).numpy()
    out = cv2.warpAffine(array, transform[:2], (size,size), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=tuple(float(-m/s) for m,s in zip(ResNet50_Weights.IMAGENET1K_V1.transforms().mean, ResNet50_Weights.IMAGENET1K_V1.transforms().std)))
    forward = transform @ np.array(metadata["original_to_input"])
    metadata.update(original_to_input=forward.tolist(), input_to_original=np.linalg.inv(forward).tolist(), augmentation={"horizontal_flip": horizontal, "vertical_flip": vertical, "angle_degrees": angle, "scale": scale, "seed": seed})
    return torch.from_numpy(out.copy()).permute(2,0,1), metadata
