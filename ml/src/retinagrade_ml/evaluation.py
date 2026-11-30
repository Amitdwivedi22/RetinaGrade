"""Offline selected-checkpoint evaluation. Never selects settings from test data."""
import argparse
import csv
import hashlib
import json
from pathlib import Path

import numpy as np
import torch
from scipy.optimize import minimize_scalar

from .classes import CLASS_NAMES
from .preprocessing import PreprocessConfig, VERSION, inference_preprocess
from .training import make_model

SCHEMA = "retinagrade.evaluation.v1"


def probabilities(logits, temperature=1.0):
    values = np.asarray(logits, dtype=np.float64)
    if values.ndim != 2 or values.shape[1] != 5 or not len(values) or not np.isfinite(values).all() or not np.isfinite(temperature) or temperature <= 0:
        raise ValueError("Invalid logits or temperature")
    shifted = values / temperature; shifted -= shifted.max(axis=1, keepdims=True)
    out = np.exp(shifted); return out / out.sum(axis=1, keepdims=True)


def assess(labels, probs):
    y = np.asarray(labels); p = np.asarray(probs, dtype=np.float64)
    if y.ndim != 1 or not len(y) or not np.issubdtype(y.dtype, np.integer) or ((y < 0) | (y > 4)).any() or p.shape != (len(y), 5) or not np.isfinite(p).all() or ((p < 0) | (p > 1)).any() or not np.allclose(p.sum(1), 1):
        raise ValueError("Invalid labels/probabilities")
    pred = p.argmax(1); cm = np.zeros((5,5), dtype=int); np.add.at(cm, (y, pred), 1)
    support = cm.sum(1); predicted = cm.sum(0); tp = cm.diagonal(); rows = []; zero_f1 = []
    for i in range(5):
        denom = support[i] + predicted[i]
        f1 = float(2*tp[i]/denom) if denom else None; zero_f1.append(f1 or 0.)
        rows.append({"grade": i, "name": CLASS_NAMES[i], "precision": float(tp[i]/predicted[i]) if predicted[i] else None, "recall": float(tp[i]/support[i]) if support[i] else None, "f1": f1, "support": int(support[i]), "undefined_reason": "no true examples" if not support[i] else "no predictions" if not predicted[i] else None})
    distance = (np.arange(5)[:,None] - np.arange(5)[None,:])**2 / 16
    expected = np.outer(support, predicted) / len(y); denominator = (distance * expected).sum()
    kappa = float(1 - (distance * cm).sum()/denominator) if denominator > 0 else None
    confidence = p.max(1); bins = []; ece = 0.
    for i in range(10):
        mask = (confidence >= i/10) & ((confidence < (i+1)/10) if i < 9 else (confidence <= 1))
        count = int(mask.sum()); acc = float((pred[mask] == y[mask]).mean()) if count else None; conf = float(confidence[mask].mean()) if count else None
        if count: ece += count/len(y)*abs(acc-conf)
        bins.append({"lower": i/10, "upper": (i+1)/10, "count": count, "accuracy": acc, "confidence": conf})
    return {"accuracy": float((pred == y).mean()), "per_class": rows, "macro_f1_zero_filled": float(np.mean(zero_f1)), "weighted_f1": float(np.dot(support, zero_f1)/len(y)), "confusion_matrix": cm.tolist(), "quadratic_kappa": kappa, "kappa_undefined_reason": "zero expected disagreement" if kappa is None else None, "log_loss": float(-np.log(np.clip(p[np.arange(len(y)),y],1e-15,1)).mean()), "brier_score": float(np.square(p-np.eye(5)[y]).sum(1).mean()), "ece_10_bins": float(ece), "reliability_bins": bins}


def fit_temperature(labels, logits):
    # Bounded positive scalar; the bound is fixed before any test evaluation.
    result = minimize_scalar(lambda log_t: assess(labels, probabilities(logits, np.exp(log_t)))["log_loss"], bounds=(-3.,3.), method="bounded")
    if not result.success: raise ValueError("Temperature fit failed")
    return float(np.exp(result.x))


def intervals(labels, probs, groups=None, seed=42, replicates=1000):
    if not 1 <= replicates <= 10000: raise ValueError("Invalid bootstrap count")
    y = np.asarray(labels); p = np.asarray(probs); rng = np.random.default_rng(seed)
    keys = ("accuracy", "macro_f1_zero_filled", "weighted_f1", "quadratic_kappa", "log_loss", "brier_score")
    samples = {k: [] for k in keys}
    units = np.arange(len(y)) if groups is None else np.unique(groups)
    for _ in range(replicates):
        chosen = rng.choice(units, len(units), replace=True)
        idx = chosen.astype(int) if groups is None else np.concatenate([np.flatnonzero(np.asarray(groups) == key) for key in chosen])
        values = assess(y[idx], p[idx])
        for key in keys:
            if values[key] is not None and np.isfinite(values[key]): samples[key].append(values[key])
    return {"method": "group percentile bootstrap" if groups is not None else "image percentile bootstrap", "confidence": .95, "seed": seed, "replicates": replicates, "intervals": {key: {"lower": float(np.percentile(v,2.5)) if len(v)>1 and len(units)>1 else None, "upper": float(np.percentile(v,97.5)) if len(v)>1 and len(units)>1 else None, "valid_replicates": len(v)} for key,v in samples.items()}}


def selected_records(manifest, split):
    if manifest.get("schema_version") != "retinagrade.dataset.v1": raise ValueError("Invalid manifest schema")
    records = manifest.get("records", []); seen = set(); digests = set(); group_splits = {}
    for r in records:
        key = (r["source_split"], r["image_id"])
        if r["split"] not in {"train", "validation", "test"} or (r["split"] == "test") != (r["source_split"] == "test"): raise ValueError("Invalid source split")
        if key in seen or r["sha256"] in digests: raise ValueError("Duplicate image in manifest")
        seen.add(key); digests.add(r["sha256"])
        if type(r["grade"]) is not int or r["grade"] not in range(5): raise ValueError("Invalid grade")
        group = r.get("group_id")
        if group is not None:
            if group in group_splits and group_splits[group] != r["split"]: raise ValueError("Group leakage")
            group_splits[group] = r["split"]
    selected = [r for r in records if r["split"] == split]
    if not selected: raise ValueError("Selected split empty")
    if any(r.get("group_id") is not None for r in selected) and not all(r.get("group_id") is not None for r in selected): raise ValueError("Incomplete groups")
    return selected


def predict(model, records, root, config):
    root = Path(root).resolve(strict=True); values = []
    for record in records:
        name = record["path"]
        if not isinstance(name,str) or Path(name).name != name: raise ValueError("Invalid image path")
        path = (root/name).resolve(strict=True)
        if path.parent != root or path.stat().st_size > 50*1024*1024: raise ValueError("Invalid image path/size")
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != record["sha256"]: raise ValueError("Image checksum mismatch")
        tensor, _ = inference_preprocess(data, config)
        with torch.no_grad(): values.append(model(tensor.unsqueeze(0)).cpu().numpy()[0])
    return np.asarray(values)


def plots(output, raw, calibrated, title_prefix=""):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fig, ax = plt.subplots(figsize=(6,5)); cm = np.asarray(raw["confusion_matrix"]); ax.imshow(cm, cmap="Blues")
    for i in range(5):
        for j in range(5): ax.text(j,i,str(cm[i,j]), ha="center", va="center")
    ax.set(xlabel="Predicted grade", ylabel="True grade", title=title_prefix + "Confusion matrix", xticks=range(5), yticks=range(5)); fig.tight_layout(); fig.savefig(output/"confusion.png"); plt.close(fig)
    fig, ax = plt.subplots(figsize=(6,5)); ax.plot([0,1],[0,1],"--",color="gray")
    for name, values in (("Raw",raw),("Temperature scaled",calibrated)):
        bins = [b for b in values["reliability_bins"] if b["count"]]
        ax.plot([b["confidence"] for b in bins], [b["accuracy"] for b in bins], "o-", label=name)
    ax.set(xlabel="Mean confidence", ylabel="Observed accuracy", xlim=(0,1), ylim=(0,1), title=title_prefix + "Top-label reliability (10 bins)"); ax.legend(); fig.tight_layout(); fig.savefig(output/"reliability.png"); plt.close(fig)


def evaluate(checkpoint_path, expected_sha, manifest_path, images, output, stage, frozen=None, calibrate=False, seed=42, replicates=1000, review_images=False):
    if stage not in {"validation", "test"} or (stage == "test" and (not frozen or calibrate)): raise ValueError("Test requires frozen validation settings and cannot fit calibration")
    if not 1 <= replicates <= 10000: raise ValueError("Invalid bootstrap count")
    checkpoint_path = Path(checkpoint_path); manifest_path = Path(manifest_path); output = Path(output)
    digest = hashlib.sha256(checkpoint_path.read_bytes()).hexdigest(); manifest_hash = hashlib.sha256(manifest_path.read_bytes()).hexdigest()
    if digest != expected_sha: raise ValueError("Checkpoint checksum mismatch")
    checkpoint = torch.load(checkpoint_path, map_location="cpu", weights_only=True)
    if checkpoint.get("schema") != "retinagrade.training.v1" or checkpoint.get("class_names") != list(CLASS_NAMES) or checkpoint.get("preprocessing_version") != VERSION or checkpoint.get("manifest_sha256") != manifest_hash or checkpoint["config"].get("smoke"): raise ValueError("Incompatible checkpoint or synthetic run")
    prep = PreprocessConfig(**checkpoint["preprocessing"])
    if prep.augment or prep.fingerprint != checkpoint["preprocessing_fingerprint"]: raise ValueError("Preprocessing mismatch")
    settings = {"schema": SCHEMA, "checkpoint_sha256": digest, "manifest_sha256": manifest_hash, "preprocessing_fingerprint": prep.fingerprint, "temperature": 1., "seed":seed, "replicates":replicates, "decision":"argmax-lowest-tie", "calibration":"none"}
    if stage == "test":
        loaded = json.loads(Path(frozen).read_text())
        for key in ("schema", "checkpoint_sha256", "manifest_sha256", "preprocessing_fingerprint", "decision"):
            if settings[key] != loaded.get(key): raise ValueError("Frozen settings mismatch")
        if loaded.get("calibration") not in {"none", "validation-temperature"} or not np.isfinite(loaded["temperature"]) or loaded["temperature"] <= 0: raise ValueError("Invalid frozen calibration")
        settings = loaded; seed = loaded["seed"]; replicates = loaded["replicates"]
    records = selected_records(json.loads(manifest_path.read_text()), stage)
    model = make_model(False); model.load_state_dict(checkpoint["model"], strict=True); model.eval(); torch.set_num_threads(1)
    logits = predict(model, records, images, prep); labels = np.array([r["grade"] for r in records]); raw_probs = probabilities(logits)
    if stage == "validation" and calibrate: settings.update(temperature=fit_temperature(labels, logits), calibration="validation-temperature")
    calibrated_probs = probabilities(logits, settings["temperature"]); raw = assess(labels,raw_probs); adjusted = assess(labels,calibrated_probs)
    groups = [r["group_id"] for r in records] if all(r.get("group_id") is not None for r in records) else None
    results = {"schema": SCHEMA, "split":stage, "settings": settings, "raw":raw, "temperature_scaled":adjusted, "raw_uncertainty":intervals(labels,raw_probs,groups,seed,replicates), "scaled_uncertainty":intervals(labels,calibrated_probs,groups,seed,replicates)}
    output.mkdir(parents=True, exist_ok=False, mode=0o700)
    (output/"results.json").write_text(json.dumps(results,indent=2,allow_nan=False)+"\n")
    if stage == "validation": (output/"frozen-settings.json").write_text(json.dumps(settings,indent=2,allow_nan=False)+"\n")
    with (output/"predictions.csv").open("w", newline="") as file:
        writer = csv.writer(file); writer.writerow(["image_id","true_grade","predicted_grade","confidence","misclassified","raw_probabilities","scaled_probabilities"])
        for record, r, p in zip(records,raw_probs,calibrated_probs): writer.writerow([record["image_id"],record["grade"],int(p.argmax()),float(p.max()),int(p.argmax())!=record["grade"],json.dumps(r.tolist()),json.dumps(p.tolist())])
    with (output/"misclassifications.csv").open("w", newline="") as file:
        writer = csv.writer(file); writer.writerow(["image_id","true_grade","predicted_grade","confidence"])
        for record, p in zip(records,calibrated_probs):
            if int(p.argmax()) != record["grade"]: writer.writerow([record["image_id"],record["grade"],int(p.argmax()),float(p.max())])
    if review_images:
        from PIL import Image, ImageDraw, ImageOps
        failed = [(r,p) for r,p in zip(records,calibrated_probs) if int(p.argmax()) != r["grade"]][:20]
        if failed:
            sheet = Image.new("RGB", (600, 180*((len(failed)+2)//3)), "white"); draw = ImageDraw.Draw(sheet)
            for i,(record,p) in enumerate(failed):
                with Image.open(Path(images)/record["path"]) as source:
                    thumb = ImageOps.exif_transpose(source).convert("RGB"); thumb.thumbnail((190,145))
                x,y = (i%3)*200,(i//3)*180; sheet.paste(thumb,(x,y)); draw.text((x,y+148), f"Example {i+1}: true {record['grade']} / pred {int(p.argmax())}", fill="black")
            sheet.save(output/"misclassification-review.png")
    plots(output,raw,adjusted)
    text = f"# Model card: {checkpoint['config']['model_version']}\n\nResearch only. Not validated for clinical use.\n\nSplit: {stage}. Checkpoint: {digest}.\n\nDataset provenance: {json.loads(manifest_path.read_text()).get('dataset','Unspecified')}; manifest SHA-256: {manifest_hash}.\n\nActual results:\n```json\n{json.dumps({'raw':raw, 'temperature_scaled':adjusted},indent=2)}\n```\n\nTraining used inverse-frequency class-weighted loss. Checkpoint selected using validation macro F1. Temperature scaling uses validation only. Validation results after fitting calibration are in-sample and optimistic. Groups are trusted only when present; otherwise patient leakage cannot be ruled out. Bootstrap intervals condition on this checkpoint and temperature; they exclude training/model-selection variability and distribution shift. Generalization to other cameras, populations and clinical workflows is unproven. No gradability assessment is provided.\n"
    (output/"model-card.md").write_text(text)
    return results


def main():
    p = argparse.ArgumentParser(description="Evaluate a trusted checkpoint, freezing validation settings before test")
    p.add_argument("--stage", choices=["validation","test"], required=True)
    for name in ("checkpoint", "checkpoint-sha256", "manifest", "images", "output"): p.add_argument("--"+name, required=True)
    p.add_argument("--frozen-settings"); p.add_argument("--temperature-scaling", action="store_true"); p.add_argument("--seed",type=int,default=42); p.add_argument("--bootstrap",type=int,default=1000)
    p.add_argument("--review-images",action="store_true",help="Write a private contact sheet of up to 20 errors")
    a=p.parse_args()
    try: evaluate(a.checkpoint,a.checkpoint_sha256,a.manifest,a.images,a.output,a.stage,a.frozen_settings,a.temperature_scaling,a.seed,a.bootstrap,a.review_images)
    except (ValueError, OSError, KeyError, RuntimeError) as exc: p.exit(2,f"Evaluation failed: {type(exc).__name__}\n")
