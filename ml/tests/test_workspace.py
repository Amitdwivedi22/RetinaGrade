import importlib.util
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from retinagrade_ml.classes import CLASS_MAPPING
from retinagrade_ml.config import load_settings, select_device
from retinagrade_ml import cli


def test_class_mapping():
    assert dict(CLASS_MAPPING) == {0: "No DR", 1: "Mild DR", 2: "Moderate DR", 3: "Severe DR", 4: "Proliferative DR"}


def test_configuration_and_device():
    assert load_settings({}).device == "cpu"
    with pytest.raises(ValueError):
        load_settings({"RETINAGRADE_DEVICE": "invalid"})
    assert select_device("cpu") == "cpu"
    with patch("torch.cuda.is_available", return_value=False):
        assert select_device("auto") == "cpu"
        with pytest.raises(RuntimeError):
            select_device("cuda")
    with patch("torch.cuda.is_available", return_value=True):
        assert select_device("auto") == "cuda"
        assert select_device("cuda") == "cuda"


@pytest.mark.parametrize("entry", [cli.evaluate])
def test_cli_no_execution(entry, monkeypatch, capsys):
    monkeypatch.setattr("sys.argv", ["program"])
    with pytest.raises(SystemExit) as error:
        entry()
    assert error.value.code != 0
    assert capsys.readouterr().err
    monkeypatch.setattr("sys.argv", ["program", "--help"])
    with pytest.raises(SystemExit) as help_exit:
        entry()
    assert help_exit.value.code == 0


def test_health_is_never_ready_for_arbitrary_checkpoint(tmp_path, monkeypatch):
    checkpoint = tmp_path / "model.pt"
    checkpoint.write_bytes(b"not a trained model")
    monkeypatch.setenv("RETINAGRADE_CHECKPOINT", str(checkpoint))
    service = Path(__file__).resolve().parents[2] / "services/ai/main.py"
    spec = importlib.util.spec_from_file_location("ai_test_app", service)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with TestClient(module.app) as client:
        assert client.get("/health/live").json() == {"status": "alive"}
        response = client.get("/health/ready")
        assert response.status_code == 503
        assert response.json()["reason"] == "MODEL_NOT_CONFIGURED"
        assert client.post("/v1/infer").status_code == 404
