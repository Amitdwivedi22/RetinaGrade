"""Local IDRiD grading validation and deterministic manifest preparation."""
import csv
import hashlib
import json
import io
import re
from collections import Counter, defaultdict
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, UnidentifiedImageError
from sklearn.model_selection import GroupShuffleSplit, train_test_split

VERSION = "retinagrade.dataset.v1"
ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,120}$")
MAX_BYTES = 50 * 1024 * 1024
MAX_PIXELS = 40_000_000


def _header(name):
    return re.sub(r"[^a-z0-9]", "", name.strip().lower())


def _columns(fieldnames, aliases):
    names = defaultdict(list)
    for name in fieldnames or []:
        names[_header(name)].append(name)
    found = [name for alias in aliases for name in names[alias]]
    if len(found) != 1:
        raise ValueError("missing or ambiguous CSV columns; expected " + "/".join(aliases))
    return found[0]


def _read_labels(path, source, errors):
    try:
        with path.open(encoding="utf-8-sig", newline="") as file:
            reader = csv.DictReader(file)
            image_col = _columns(reader.fieldnames, ("imagename", "imageno"))
            grade_col = _columns(reader.fieldnames, ("retinopathygrade", "drgrade"))
            rows = []
            seen = {}
            for line, row in enumerate(reader, 2):
                raw = (row.get(image_col) or "").strip()
                image_id = re.sub(r"\.(jpg|jpeg|png)$", "", raw, flags=re.I)
                value = (row.get(grade_col) or "").strip()
                if not ID_PATTERN.fullmatch(image_id):
                    errors.append(f"{source} label row {line}: invalid image ID")
                    continue
                if image_id in seen:
                    errors.append(f"{source}/{image_id}: repeated image ID" + (" with conflicting labels" if seen[image_id] != value else ""))
                    continue
                seen[image_id] = value
                if value not in {"0", "1", "2", "3", "4"}:
                    errors.append(f"{source}/{image_id}: invalid DR grade")
                    continue
                rows.append({"image_id": image_id, "grade": int(value), "source_split": source})
            return rows
    except ValueError as exc:
        errors.append(f"{source} labels invalid: {exc}")
        return []
    except (OSError, UnicodeError, csv.Error):
        errors.append(f"{source} labels unavailable or invalid")
        return []


def _image_index(directory, source, errors):
    result = defaultdict(list)
    try:
        for path in sorted(directory.iterdir(), key=lambda p: p.name):
            if path.is_symlink():
                errors.append(f"{source}: symbolic link rejected")
            elif path.is_file() and path.suffix.lower() in {".jpg", ".jpeg", ".png"}:
                if ID_PATTERN.fullmatch(path.stem):
                    result[path.stem].append(path)
                else:
                    errors.append(f"{source}: invalid image filename")
    except OSError:
        errors.append(f"{source}: image directory unavailable")
    return result


def _groups(path, records, errors):
    if path is None:
        return
    groups = {}
    try:
        with path.open(encoding="utf-8-sig", newline="") as file:
            reader = csv.DictReader(file)
            image = _columns(reader.fieldnames, ("imageid",))
            source = _columns(reader.fieldnames, ("sourcesplit",))
            group = _columns(reader.fieldnames, ("groupid",))
            for line, row in enumerate(reader, 2):
                key = ((row.get(source) or "").strip(), (row.get(image) or "").strip())
                value = (row.get(group) or "").strip()
                if key[0] not in {"train", "test"} or not ID_PATTERN.fullmatch(key[1]) or not ID_PATTERN.fullmatch(value) or key in groups:
                    errors.append(f"group mapping row {line}: invalid or duplicate mapping")
                else:
                    groups[key] = value
    except (OSError, UnicodeError, csv.Error, ValueError):
        errors.append("group mapping unavailable or invalid")
        return
    expected = {(r["source_split"], r["image_id"]) for r in records}
    if set(groups) != expected:
        errors.append("group mapping must cover each labeled image exactly once with no extras")
    for row in records:
        row["group_id"] = groups.get((row["source_split"], row["image_id"]))
    train = {r["group_id"] for r in records if r["source_split"] == "train"}
    test = {r["group_id"] for r in records if r["source_split"] == "test"}
    if (train & test) - {None}:
        errors.append("group appears in both official training and test sets")


def prepare(train_images, train_labels, test_images, test_labels, output, groups=None, seed=42, validation_fraction=0.2):
    if not 0 < validation_fraction < 1:
        raise ValueError("validation fraction must be between 0 and 1")
    output = Path(output)
    output.mkdir(mode=0o700, parents=True, exist_ok=False)
    errors = []
    dirs = {"train": Path(train_images), "test": Path(test_images)}
    labels = {"train": Path(train_labels), "test": Path(test_labels)}
    rows = []
    for source in ("train", "test"):
        records = _read_labels(labels[source], source, errors)
        index = _image_index(dirs[source], source, errors)
        expected = {row["image_id"] for row in records}
        for extra in sorted(set(index) - expected):
            errors.append(f"{source}/{extra}: image without valid label")
        for row in records:
            candidates = index.get(row["image_id"], [])
            if len(candidates) != 1:
                errors.append(f"{source}/{row['image_id']}: missing or ambiguous image")
                continue
            path = candidates[0]
            try:
                if path.stat().st_size > MAX_BYTES:
                    raise ValueError("size")
                payload = path.read_bytes()
                if not payload:
                    raise ValueError("empty")
                with Image.open(io.BytesIO(payload)) as header:
                    if header.format not in {"JPEG", "PNG"} or header.width * header.height > MAX_PIXELS:
                        raise ValueError("unsupported or oversized image")
                cv2.setNumThreads(1)
                image = cv2.imdecode(np.frombuffer(payload, dtype=np.uint8), cv2.IMREAD_COLOR)
                if image is None or image.shape[0] * image.shape[1] > MAX_PIXELS:
                    raise ValueError("decode")
                row.update(path=path.name, sha256=hashlib.sha256(payload).hexdigest(), group_id=None)
                rows.append(row)
            except (OSError, ValueError, cv2.error, UnidentifiedImageError, Image.DecompressionBombError):
                errors.append(f"{source}/{row['image_id']}: unreadable, corrupt, or oversized image")
    by_hash = defaultdict(list)
    for row in rows:
        by_hash[row["sha256"]].append(row)
    for same in by_hash.values():
        if len(same) > 1:
            refs = ", ".join(f"{r['source_split']}/{r['image_id']}" for r in same)
            grades = {r["grade"] for r in same}
            errors.append(f"duplicate image bytes ({refs})" + (" with conflicting labels" if len(grades) > 1 else ""))
    _groups(Path(groups) if groups else None, rows, errors)
    train = [r for r in rows if r["source_split"] == "train"]
    test = [r for r in rows if r["source_split"] == "test"]
    if not train or not test:
        errors.append("both official splits must contain valid images")
    if not errors:
        try:
            indices = np.arange(len(train)); grades = np.array([r["grade"] for r in train])
            if groups:
                group_ids = np.array([r["group_id"] for r in train])
                total = Counter(grades); best = None
                for a, b in GroupShuffleSplit(n_splits=256, test_size=validation_fraction, random_state=seed).split(indices, grades, group_ids):
                    left, right = Counter(grades[a]), Counter(grades[b])
                    if set(left) != set(total) or set(right) != set(total):
                        continue
                    score = abs(len(b) / len(train) - validation_fraction) + sum(abs(right[k] / len(b) - total[k] / len(train)) for k in total)
                    if best is None or score < best[0]: best = (score, a, b)
                if best is None: raise ValueError("no class-preserving group split")
                _, train_idx, val_idx = best
            else:
                train_idx, val_idx = train_test_split(indices, test_size=validation_fraction, random_state=seed, stratify=grades)
            for idx in train_idx: train[int(idx)]["split"] = "train"
            for idx in val_idx: train[int(idx)]["split"] = "validation"
            for row in test: row["split"] = "test"
        except ValueError:
            errors.append("cannot create class-preserving split; provide sufficient examples and groups")
    counts = {split: {str(i): sum(r.get("split") == split and r["grade"] == i for r in rows) for i in range(5)} for split in ("train", "validation", "test")}
    source_counts = {source: {str(i): sum(r["source_split"] == source and r["grade"] == i for r in rows) for i in range(5)} for source in ("train", "test")}
    report = {"status": "failed" if errors else "valid", "errors": errors, "counts": counts, "source_counts": source_counts,
              "warning": "Patient-level leakage cannot be ruled out without a complete group mapping." if groups is None else "Group isolation depends on the accuracy of the supplied mapping."}
    (output / "validation-report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    (output / "validation-report.txt").write_text("Status: " + report["status"] + "\n" + report["warning"] + "\n" + "\n".join(errors) + "\nSource class counts: " + json.dumps(source_counts) + "\nOutput class counts: " + json.dumps(counts) + "\n", encoding="utf-8")
    if errors:
        return False
    metadata = {"schema_version": VERSION, "dataset": "IDRiD disease grading", "seed": seed, "validation_fraction": validation_fraction,
                "split_method": "group_shuffle_class_balanced" if groups else "stratified_image", "class_counts": counts,
                "label_sha256": {source: hashlib.sha256(path.read_bytes()).hexdigest() for source, path in labels.items()},
                "group_mapping_sha256": hashlib.sha256(Path(groups).read_bytes()).hexdigest() if groups else None,
                "records": sorted(rows, key=lambda r: (r["source_split"], r["image_id"]))}
    temporary = output / ".manifest.tmp"
    temporary.write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    temporary.replace(output / "manifest.json")
    return True
