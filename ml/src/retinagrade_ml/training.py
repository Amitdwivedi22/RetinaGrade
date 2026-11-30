"""Research training only; synthetic smoke runs are not model artifacts."""
import argparse
import hashlib
import io
import json
import math
import os
import random
import re
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np
import torch
import torchvision
from PIL import Image
from sklearn.metrics import cohen_kappa_score, f1_score
from torch import nn
from torchvision.models import EfficientNet_B0_Weights, efficientnet_b0

from .classes import CLASS_NAMES
from .config import select_device
from .preprocessing import PreprocessConfig, VERSION, inference_preprocess, training_preprocess


@dataclass(frozen=True)
class TrainingConfig:
    model_version: str = "research-v1"
    seed: int = 42
    head_epochs: int = 2
    finetune_epochs: int = 4
    unfreeze_blocks: int = 2
    head_lr: float = 0.001
    finetune_lr: float = 0.0001
    batch_size: int = 8
    patience: int = 3
    size: int = 224
    augment: bool = True
    contrast: bool = False
    device: str = "cpu"
    smoke: bool = False

    def validate(self):
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._+-]{0,119}", self.model_version): raise ValueError("Invalid model version")
        if self.head_epochs < 1 or self.finetune_epochs < 1 or not 1 <= self.unfreeze_blocks <= 9 or self.batch_size < 2 or self.patience < 1 or not math.isfinite(self.head_lr) or not math.isfinite(self.finetune_lr) or self.head_lr <= 0 or self.finetune_lr <= 0 or self.seed < 0 or self.device not in {"cpu", "cuda", "auto"}: raise ValueError("Invalid training configuration")
        PreprocessConfig(size=self.size, contrast=self.contrast, weights="EfficientNet_B0_Weights.IMAGENET1K_V1")


def load_manifest(path: Path, root: Path):
    data = path.read_bytes(); manifest = json.loads(data)
    if manifest.get("schema_version") != "retinagrade.dataset.v1" or not isinstance(manifest.get("records"), list): raise ValueError("Invalid manifest")
    root = root.resolve(strict=True); seen = set(); hashes = set(); train = []; val = []
    for record in manifest["records"]:
        split, source = record.get("split"), record.get("source_split")
        if split not in {"train", "validation", "test"} or source not in {"train", "test"} or (split == "test") != (source == "test"): raise ValueError("Invalid split")
        image_id = record.get("image_id")
        if not isinstance(image_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,120}", image_id): raise ValueError("Invalid image ID")
        key = (source, image_id); digest = record.get("sha256")
        if key in seen or digest in hashes or not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest): raise ValueError("Duplicate or invalid record")
        seen.add(key); hashes.add(digest)
        if type(record.get("grade")) is not int or record["grade"] not in range(5): raise ValueError("Invalid grade")
        if split == "test": continue
        name = record.get("path")
        if not isinstance(name, str) or Path(name).name != name or not name: raise ValueError("Invalid image path")
        target = (root / name).resolve(strict=True)
        if target.parent != root or not target.is_file(): raise ValueError("Image outside training directory")
        if target.stat().st_size > 50 * 1024 * 1024: raise ValueError("Image exceeds size limit")
        blob = target.read_bytes()
        if hashlib.sha256(blob).hexdigest() != digest: raise ValueError("Image checksum mismatch")
        (train if split == "train" else val).append((target, record["grade"]))
    if not train or not val or set(y for _, y in train) != set(range(5)): raise ValueError("Train and validation data and all five training classes are required")
    return train, val, hashlib.sha256(data).hexdigest()


def make_model(pretrained=True):
    model = efficientnet_b0(weights=EfficientNet_B0_Weights.IMAGENET1K_V1 if pretrained else None)
    model.classifier[1] = nn.Linear(model.classifier[1].in_features, 5)
    return model


def set_phase(model, fine, blocks):
    for p in model.features.parameters(): p.requires_grad = False
    if fine:
        for block in list(model.features.children())[-blocks:]:
            for p in block.parameters(): p.requires_grad = True
    for p in model.classifier.parameters(): p.requires_grad = True


def _save(path, obj):
    temporary = path.with_suffix(path.suffix + ".tmp")
    torch.save(obj, temporary); os.replace(temporary, path)


def _examples(smoke):
    if not smoke: raise ValueError("Manifest required")
    records = []
    for i in range(15):
        rng = np.random.default_rng(i); array = rng.integers(0, 256, (40, 40, 3), dtype=np.uint8)
        buffer = io.BytesIO(); Image.fromarray(array).save(buffer, format="PNG")
        records.append((buffer.getvalue(), i % 5))
    return records[:10], records[10:], "synthetic-smoke-v1"


def run(config: TrainingConfig, output: Path, manifest: Path | None = None, image_root: Path | None = None, resume: bool = False, stop_after: int | None = None):
    config.validate(); output = Path(output)
    if config.smoke:
        if manifest or image_root: raise ValueError("Smoke mode cannot use real data")
        train, val, manifest_hash = _examples(True)
    else:
        if not manifest or not image_root: raise ValueError("Manifest and train image directory are required")
        train, val, manifest_hash = load_manifest(manifest, image_root)
    if not resume: output.mkdir(parents=True, mode=0o700, exist_ok=False)
    elif not output.is_dir(): raise ValueError("Resume directory missing")
    random.seed(config.seed); np.random.seed(config.seed); torch.manual_seed(config.seed); torch.use_deterministic_algorithms(True)
    torch.set_num_threads(1)
    device = torch.device(select_device(config.device)); model = make_model(pretrained=not config.smoke and not resume).to(device)
    prep = PreprocessConfig(size=config.size, contrast=config.contrast, weights="EfficientNet_B0_Weights.IMAGENET1K_V1")
    trainprep = PreprocessConfig(size=config.size, contrast=config.contrast, augment=config.augment, weights=prep.weights)
    counts = np.bincount([y for _, y in train], minlength=5)
    weights = torch.tensor(len(train) / (5 * counts), dtype=torch.float32, device=device)
    criterion = nn.CrossEntropyLoss(weight=weights, reduction="none")
    cfg = asdict(config); epoch = 0; best = -1.0; stale = 0; old_phase = None; optimizer = None; history = []
    if resume:
        checkpoint = torch.load(output / "last.pt", map_location="cpu", weights_only=True)
        if checkpoint["config"] != cfg or checkpoint["manifest_sha256"] != manifest_hash or checkpoint["preprocessing_fingerprint"] != prep.fingerprint or checkpoint["preprocessing_version"] != VERSION: raise ValueError("Checkpoint configuration or dataset mismatch")
        model.load_state_dict(checkpoint["model"]); epoch = checkpoint["epoch"]; best = checkpoint["best"]; stale = checkpoint["stale"]; old_phase = checkpoint["phase"]; history = checkpoint["history"]
        set_phase(model, old_phase == "fine", config.unfreeze_blocks)
        optimizer = torch.optim.Adam((p for p in model.parameters() if p.requires_grad), lr=config.head_lr if old_phase == "head" else config.finetune_lr)
        optimizer.load_state_dict(checkpoint["optimizer"]); torch.set_rng_state(checkpoint["torch_rng"])
        if device.type == "cuda" and checkpoint["cuda_rng"]: torch.cuda.set_rng_state_all(checkpoint["cuda_rng"])
    def run_epoch(records, training, number):
        order = np.random.default_rng(config.seed + number).permutation(len(records)) if training else np.arange(len(records))
        model.train(training)
        if training:
            for block in model.features.children():
                if not any(p.requires_grad for p in block.parameters()): block.eval()
        loss_sum = 0.; n = 0; truth = []; predictions = []
        batches = [order[start:start + config.batch_size] for start in range(0, len(order), config.batch_size)]
        if training and len(batches) > 1 and len(batches[-1]) == 1:
            batches[-2] = np.concatenate((batches[-2], batches[-1])); batches.pop()
        for ids in batches:
            tensors = []; ys = []
            for index in ids:
                source, y = records[int(index)]; data = source if isinstance(source, bytes) else source.read_bytes()
                tensor, _ = training_preprocess(data, trainprep, seed=config.seed + number * len(records) + int(index)) if training else inference_preprocess(data, prep)
                tensors.append(tensor); ys.append(y)
            # BatchNorm needs more than one sample on the fine-tuning path.
            if training and len(ys) == 1: raise ValueError("Training batch of one; choose a compatible batch size")
            x = torch.stack(tensors).to(device); y = torch.tensor(ys, device=device)
            if training: optimizer.zero_grad(set_to_none=True)
            with torch.set_grad_enabled(training):
                logits = model(x); loss = criterion(logits, y).mean()
                if training: loss.backward(); optimizer.step()
            loss_sum += float(loss.item()) * len(ys); n += len(ys); truth.extend(ys); predictions.extend(logits.argmax(1).cpu().tolist())
        macro = float(f1_score(truth, predictions, labels=list(range(5)), average="macro", zero_division=0))
        kappa = float(cohen_kappa_score(truth, predictions, labels=list(range(5)), weights="quadratic"))
        return {"loss": loss_sum/n, "macro_f1": macro, "quadratic_kappa": kappa if np.isfinite(kappa) else None}
    while epoch < config.head_epochs + config.finetune_epochs and not (old_phase == "fine" and stale >= config.patience):
        phase = "head" if epoch < config.head_epochs else "fine"
        if phase != old_phase:
            if phase == "fine": stale = 0
            set_phase(model, phase == "fine", config.unfreeze_blocks)
            optimizer = torch.optim.Adam((p for p in model.parameters() if p.requires_grad), lr=config.head_lr if phase == "head" else config.finetune_lr)
            old_phase = phase
        train_metrics = run_epoch(train, True, epoch); val_metrics = run_epoch(val, False, epoch)
        score = val_metrics["macro_f1"]; improved = score > best
        if improved: best, stale = score, 0
        else: stale += 1
        epoch += 1; history.append({"epoch": epoch, "phase": phase, "train": train_metrics, "validation": val_metrics})
        checkpoint = {"schema": "retinagrade.training.v1", "model": model.state_dict(), "optimizer": optimizer.state_dict(), "epoch": epoch, "phase": phase, "best": best, "stale": stale, "history": history, "config": cfg, "manifest_sha256": manifest_hash, "preprocessing_version": VERSION, "preprocessing_fingerprint": prep.fingerprint, "preprocessing": asdict(prep), "class_names": list(CLASS_NAMES), "torch_rng": torch.get_rng_state(), "cuda_rng": torch.cuda.get_rng_state_all() if device.type == "cuda" else [], "torch_version": str(torch.__version__), "torchvision_version": str(torchvision.__version__)}
        if improved: _save(output / "best.pt", checkpoint)
        _save(output / "last.pt", checkpoint)
        if stop_after is not None and epoch >= stop_after: break
    if not (output / "best.pt").exists(): raise ValueError("No best checkpoint")
    best_checkpoint = torch.load(output / "best.pt", map_location="cpu", weights_only=True)
    _save(output / "weights.pt", best_checkpoint["model"])
    digest = hashlib.sha256((output / "weights.pt").read_bytes()).hexdigest()
    meta = {"architecture": "torchvision.efficientnet_b0", "pretrained_weights": "none-synthetic" if config.smoke else "EfficientNet_B0_Weights.IMAGENET1K_V1", "synthetic_smoke": config.smoke, "model_version": config.model_version, "class_mapping": dict(enumerate(CLASS_NAMES)), "preprocessing_version": VERSION, "preprocessing_fingerprint": prep.fingerprint, "preprocessing": asdict(prep), "training": cfg, "dataset_manifest_sha256": manifest_hash, "weights_sha256": digest, "best_checkpoint_sha256": hashlib.sha256((output / "best.pt").read_bytes()).hexdigest(), "best_validation_macro_f1": best_checkpoint["best"]}
    tmp = output / ".metadata.tmp"; tmp.write_text(json.dumps(meta, indent=2) + "\n"); os.replace(tmp, output / "metadata.json")
    return history


def main():
    p = argparse.ArgumentParser(description="Train a research EfficientNet-B0; test data is excluded")
    p.add_argument("--manifest", type=Path); p.add_argument("--train-images", type=Path); p.add_argument("--output", type=Path, required=True)
    p.add_argument("--model-version", default="research-v1"); p.add_argument("--seed", type=int, default=42); p.add_argument("--head-epochs", type=int, default=2); p.add_argument("--finetune-epochs", type=int, default=4); p.add_argument("--unfreeze-blocks", type=int, default=2); p.add_argument("--head-lr", type=float, default=.001); p.add_argument("--finetune-lr", type=float, default=.0001); p.add_argument("--batch-size", type=int, default=8); p.add_argument("--patience", type=int, default=3); p.add_argument("--size", type=int, default=224); p.add_argument("--device", choices=["cpu", "cuda", "auto"], default="cpu"); p.add_argument("--no-augment", action="store_true"); p.add_argument("--contrast", action="store_true"); p.add_argument("--smoke", action="store_true"); p.add_argument("--resume", action="store_true")
    a = p.parse_args(); cfg = TrainingConfig(model_version=a.model_version, seed=a.seed, head_epochs=a.head_epochs, finetune_epochs=a.finetune_epochs, unfreeze_blocks=a.unfreeze_blocks, head_lr=a.head_lr, finetune_lr=a.finetune_lr, batch_size=a.batch_size, patience=a.patience, size=a.size, augment=not a.no_augment, contrast=a.contrast, device=a.device, smoke=a.smoke)
    try: run(cfg, a.output, a.manifest, a.train_images, a.resume)
    except (ValueError, OSError, RuntimeError) as exc: p.exit(2, f"Training failed: {exc}\n")
