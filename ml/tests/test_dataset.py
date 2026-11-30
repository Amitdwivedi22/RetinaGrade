import csv
import json
from pathlib import Path

import cv2
import numpy as np
import pytest

from retinagrade_ml.dataset import prepare


def fixture(root):
    root.mkdir(parents=True, exist_ok=True)
    for split, number in (("train", 25), ("test", 5)):
        folder = root / split; folder.mkdir()
        with (root / f"{split}.csv").open("w", newline="") as file:
            writer = csv.writer(file); writer.writerow(["Image name", "Retinopathy grade", "Risk of DME"])
            for i in range(number):
                name = f"{split}_{i}"
                rng = np.random.default_rng(i + (0 if split == "train" else 100))
                assert cv2.imwrite(str(folder / f"{name}.jpg"), rng.integers(0, 255, (20, 20, 3), dtype=np.uint8))
                writer.writerow([name, i % 5, 0])
    return (root / "train", root / "train.csv", root / "test", root / "test.csv")


def test_deterministic_and_official_test_preserved(tmp_path):
    args = fixture(tmp_path / "raw")
    assert prepare(*args, tmp_path / "one")
    assert prepare(*args, tmp_path / "two")
    one = json.loads((tmp_path / "one/manifest.json").read_text())
    two = json.loads((tmp_path / "two/manifest.json").read_text())
    assert one == two
    assert sum(r["split"] == "test" and r["source_split"] == "test" for r in one["records"]) == 5
    assert all(r["source_split"] == "test" for r in one["records"] if r["split"] == "test")
    assert all(r["group_id"] is None for r in one["records"])
    assert "leakage" in (tmp_path / "one/validation-report.txt").read_text()


@pytest.mark.parametrize("kind", ["missing", "corrupt", "bad_grade", "duplicate"])
def test_invalid_data_never_publishes_manifest(tmp_path, kind):
    args = fixture(tmp_path / "raw")
    if kind == "missing": (args[0] / "train_0.jpg").unlink()
    if kind == "corrupt": (args[0] / "train_0.jpg").write_bytes(b"broken")
    if kind == "bad_grade":
        with args[1].open("a") as f: f.write("bad,8,0\n")
    if kind == "duplicate": (args[2] / "test_0.jpg").write_bytes((args[0] / "train_1.jpg").read_bytes())
    output = tmp_path / "out"
    assert not prepare(*args, output)
    assert not (output / "manifest.json").exists()
    assert json.loads((output / "validation-report.json").read_text())["errors"]


def test_group_separation_and_incomplete_mapping(tmp_path):
    args = fixture(tmp_path / "raw"); mapping = tmp_path / "groups.csv"
    with mapping.open("w", newline="") as f:
        w = csv.writer(f); w.writerow(["source_split", "image_id", "group_id"])
        for split, n in (("train", 25), ("test", 5)):
            for i in range(n): w.writerow([split, f"{split}_{i}", f"{split}_group_{i}"])
    assert prepare(*args, tmp_path / "ok", groups=mapping)
    records = json.loads((tmp_path / "ok/manifest.json").read_text())["records"]
    assignments = {}
    for row in records:
        assert row["group_id"] not in assignments or assignments[row["group_id"]] == row["split"]
        assignments[row["group_id"]] = row["split"]
    mapping.write_text(mapping.read_text().replace("test_group_0", "train_group_0"))
    assert not prepare(*args, tmp_path / "overlap", groups=mapping)
    assert "group appears" in (tmp_path / "overlap/validation-report.txt").read_text()


def test_duplicate_id_conflict_and_unrecognized_headers(tmp_path):
    args = fixture(tmp_path / "raw")
    with args[1].open("a") as f: f.write("train_0,4,0\n")
    assert not prepare(*args, tmp_path / "duplicates")
    assert "conflicting labels" in (tmp_path / "duplicates/validation-report.txt").read_text()
    args[1].write_text("unknown,grade\na,1\n")
    assert not prepare(*args, tmp_path / "bad-headers")
    assert "expected" in (tmp_path / "bad-headers/validation-report.txt").read_text()


def test_incomplete_groups_and_impossible_stratification(tmp_path):
    args = fixture(tmp_path / "raw"); group_file = tmp_path / "groups.csv"
    group_file.write_text("source_split,image_id,group_id\ntrain,train_0,group_0\n")
    assert not prepare(*args, tmp_path / "incomplete", groups=group_file)
    assert "cover each" in (tmp_path / "incomplete/validation-report.txt").read_text()
    assert not prepare(*args, tmp_path / "impossible", validation_fraction=0.01)
    assert "class-preserving" in (tmp_path / "impossible/validation-report.txt").read_text()


def test_output_cannot_overwrite_existing(tmp_path):
    args = fixture(tmp_path / "raw"); output = tmp_path / "existing"; output.mkdir()
    sentinel = output / "keep"; sentinel.write_text("keep")
    with pytest.raises(FileExistsError): prepare(*args, output)
    assert sentinel.read_text() == "keep"
