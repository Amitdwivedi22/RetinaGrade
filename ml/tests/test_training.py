import hashlib
import json
from pathlib import Path

import pytest
import torch

from retinagrade_ml.training import TrainingConfig, load_manifest, make_model, run, set_phase
from retinagrade_ml.preprocessing import PreprocessConfig


def test_smoke_resume_matches_continuous(tmp_path):
    cfg = TrainingConfig(smoke=True, model_version="synthetic-test", size=64, head_epochs=1, finetune_epochs=1, batch_size=5, patience=3)
    full = tmp_path / "full"; partial = tmp_path / "resume"
    a = run(cfg, full)
    run(cfg, partial, stop_after=1)
    b = run(cfg, partial, resume=True)
    assert a == b and [row["phase"] for row in a] == ["head", "fine"]
    first = torch.load(full / "last.pt", weights_only=True); second = torch.load(partial / "last.pt", weights_only=True)
    assert all(torch.equal(first["model"][key], second["model"][key]) for key in first["model"])
    metadata = json.loads((partial / "metadata.json").read_text())
    assert metadata["synthetic_smoke"] and metadata["pretrained_weights"] == "none-synthetic"
    assert metadata["weights_sha256"] == hashlib.sha256((partial / "weights.pt").read_bytes()).hexdigest()
    assert metadata["best_checkpoint_sha256"] == hashlib.sha256((partial / "best.pt").read_bytes()).hexdigest()
    with pytest.raises(ValueError): run(TrainingConfig(smoke=True, size=64, head_epochs=1, finetune_epochs=1, batch_size=5, seed=9), partial, resume=True)
    with pytest.raises(FileExistsError): run(cfg, full)


def test_model_freezing_and_weights_normalization():
    model = make_model(False); set_phase(model, False, 2)
    assert all(not p.requires_grad for p in model.features.parameters())
    assert all(p.requires_grad for p in model.classifier.parameters())
    set_phase(model, True, 2)
    assert any(p.requires_grad for p in model.features[-1].parameters())
    assert all(not p.requires_grad for p in model.features[0].parameters())
    assert PreprocessConfig(weights="EfficientNet_B0_Weights.IMAGENET1K_V1").weights.startswith("EfficientNet")


def test_manifest_refuses_duplicates_and_never_opens_test(tmp_path):
    image_root = tmp_path / "images"; image_root.mkdir(); records = []
    for i in range(10):
        data = f"synthetic-{i}".encode(); (image_root / f"{i}.png").write_bytes(data)
        records.append({"image_id":str(i), "source_split":"train", "split":"train" if i < 5 else "validation", "grade":i % 5, "path":f"{i}.png", "sha256":hashlib.sha256(data).hexdigest()})
    records.append({"image_id":"heldout", "source_split":"test", "split":"test", "grade":1, "path":"missing-test.png", "sha256":"a"*64})
    manifest = tmp_path / "manifest.json"; manifest.write_text(json.dumps({"schema_version":"retinagrade.dataset.v1", "records":records}))
    train, val, _ = load_manifest(manifest, image_root); assert len(train) == len(val) == 5
    (image_root / "0.png").write_bytes(b"modified")
    with pytest.raises(ValueError, match="checksum"): load_manifest(manifest, image_root)
    records[1]["sha256"] = records[0]["sha256"]; manifest.write_text(json.dumps({"schema_version":"retinagrade.dataset.v1", "records":records}))
    (image_root / "0.png").write_bytes(b"synthetic-0")
    with pytest.raises(ValueError, match="Duplicate"): load_manifest(manifest, image_root)
