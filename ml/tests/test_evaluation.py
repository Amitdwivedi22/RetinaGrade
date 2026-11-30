import json
import numpy as np
import pytest

from retinagrade_ml.evaluation import assess, probabilities, fit_temperature, intervals, selected_records, plots, evaluate


def test_known_metrics_and_undefined_classes():
    p = np.eye(5)[[0,1,1,3,4]]
    result = assess(np.arange(5),p)
    assert result["accuracy"] == .8
    assert result["confusion_matrix"][2][1] == 1
    assert result["per_class"][2]["precision"] is None
    singleton = assess(np.array([0]),np.eye(5)[[0]])
    assert singleton["quadratic_kappa"] is None and singleton["per_class"][4]["recall"] is None
    assert result["brier_score"] == .4
    with pytest.raises(ValueError): assess(np.array([8]),p[:1])


def test_calibration_and_bootstrap():
    logits = np.array([[8,0,0,0,0],[8,0,0,0,0],[0,8,0,0,0],[0,8,0,0,0]],dtype=float)
    y = np.array([0,1,1,0]); t = fit_temperature(y,logits)
    assert t > 0 and assess(y,probabilities(logits,t))["log_loss"] <= assess(y,probabilities(logits))["log_loss"]
    first = intervals(y,probabilities(logits),seed=3,replicates=20)
    assert first == intervals(y,probabilities(logits),seed=3,replicates=20)
    grouped = intervals(y,probabilities(logits),groups=["a","a","b","b"],replicates=10)
    assert grouped["method"].startswith("group")


def test_split_leakage_and_settings_enforcement(tmp_path):
    records = [{"source_split":"train","split":"validation","image_id":"a","sha256":"a"*64,"grade":1,"group_id":"same"}, {"source_split":"test","split":"test","image_id":"b","sha256":"b"*64,"grade":2,"group_id":"same"}]
    with pytest.raises(ValueError,match="Group leakage"): selected_records({"schema_version":"retinagrade.dataset.v1","records":records},"test")
    with pytest.raises(ValueError,match="frozen"): evaluate(None,None,None,None,tmp_path/"unused","test")
    assert not (tmp_path/"unused").exists()


def test_reports_render_without_real_predictions(tmp_path):
    raw = assess(np.arange(5), np.eye(5))
    plots(tmp_path,raw,raw)
    assert (tmp_path/"confusion.png").stat().st_size > 0
    assert (tmp_path/"reliability.png").stat().st_size > 0


def test_validation_freeze_then_test_with_synthetic_model(tmp_path, monkeypatch):
    import hashlib
    import torch
    from PIL import Image
    from dataclasses import asdict
    import retinagrade_ml.evaluation as module
    from retinagrade_ml.preprocessing import PreprocessConfig, VERSION
    from retinagrade_ml.classes import CLASS_NAMES
    model = torch.nn.Sequential(torch.nn.AdaptiveAvgPool2d(1),torch.nn.Flatten(),torch.nn.Linear(3,5))
    monkeypatch.setattr(module,"make_model",lambda _: model)
    records=[]; root=tmp_path/"images"; root.mkdir()
    for i,split in enumerate(("validation","test")):
        file=root/f"{i}.png"; Image.new("RGB",(40,40),(i*40,30,50)).save(file)
        records.append({"image_id":str(i),"path":file.name,"grade":i,"source_split":"test" if split=="test" else "train","split":split,"sha256":hashlib.sha256(file.read_bytes()).hexdigest(),"group_id":None})
    manifest=tmp_path/"manifest.json"; manifest.write_text(json.dumps({"schema_version":"retinagrade.dataset.v1","dataset":"SYNTHETIC TEST ONLY","records":records}))
    prep=PreprocessConfig(size=64,weights="EfficientNet_B0_Weights.IMAGENET1K_V1")
    cp=tmp_path/"checkpoint.pt"; torch.save({"schema":"retinagrade.training.v1","class_names":list(CLASS_NAMES),"preprocessing_version":VERSION,"manifest_sha256":hashlib.sha256(manifest.read_bytes()).hexdigest(),"config":{"smoke":False,"model_version":"synthetic-test-only"},"preprocessing":asdict(prep),"preprocessing_fingerprint":prep.fingerprint,"model":model.state_dict()},cp)
    digest=hashlib.sha256(cp.read_bytes()).hexdigest(); validation=tmp_path/"validation"; test=tmp_path/"test"
    evaluate(cp,digest,manifest,root,validation,"validation",calibrate=True,replicates=5)
    frozen=validation/"frozen-settings.json"
    evaluate(cp,digest,manifest,root,test,"test",frozen=frozen)
    assert json.loads((test/"results.json").read_text())["split"]=="test"
    assert (test/"model-card.md").exists() and (test/"misclassifications.csv").exists()
    with pytest.raises(ValueError,match="checksum"): evaluate(cp,"wrong",manifest,root,tmp_path/"bad","validation")
    with pytest.raises(ValueError): evaluate(cp,digest,manifest,root,tmp_path/"refit","test",frozen=frozen,calibrate=True)
