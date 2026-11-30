"""Write private inspection sheets for explicitly supplied local images."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from torchvision.models import ResNet50_Weights

from .preprocessing import PreprocessConfig, decode_image, deterministic


def main():
    parser = argparse.ArgumentParser(description="Create private preprocessing inspection sheets")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--size", type=int, default=224)
    parser.add_argument("--contrast", action="store_true")
    parser.add_argument("images", nargs="+", type=Path)
    args = parser.parse_args()
    config = PreprocessConfig(size=args.size, contrast=args.contrast)
    args.output.mkdir(parents=True, exist_ok=False, mode=0o700)
    for index, path in enumerate(args.images):
        if path.stat().st_size > 50 * 1024 * 1024:
            raise ValueError("Input exceeds size limit")
        data = path.read_bytes()
        rgb, _, _ = decode_image(data)
        tensor, meta = deterministic(data, config)
        preview = rgb.copy()
        x0,y0,x1,y1 = meta["crop_box"]
        cv2.rectangle(preview, (x0,y0), (x1-1,y1-1), (255,0,0), max(1, min(preview.shape[:2])//300))
        left = Image.fromarray(preview); left.thumbnail((512,512))
        weights = ResNet50_Weights.IMAGENET1K_V1.transforms()
        arr = tensor.permute(1,2,0).numpy() * np.array(weights.std) + np.array(weights.mean)
        right = Image.fromarray(np.uint8(np.clip(arr * 255, 0, 255)))
        sheet = Image.new("RGB", (512+config.size, max(512,config.size)), "black")
        sheet.paste(left, ((512-left.width)//2, (512-left.height)//2)); sheet.paste(right, (512,0))
        sheet.save(args.output / f"{index:03d}.png")
        (args.output / f"{index:03d}.json").write_text(json.dumps(meta, indent=2)+"\n", encoding="utf-8")


if __name__ == "__main__":
    main()
