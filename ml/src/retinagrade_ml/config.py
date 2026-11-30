from pathlib import Path
from typing import Literal, Mapping
import os

from pydantic import BaseModel, ConfigDict, ValidationError


class Settings(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    device: Literal["cpu", "auto", "cuda"] = "cpu"
    checkpoint: Path | None = None


def load_settings(environ: Mapping[str, str] | None = None) -> Settings:
    env = os.environ if environ is None else environ
    try:
        return Settings(device=env.get("RETINAGRADE_DEVICE", "cpu"), checkpoint=env.get("RETINAGRADE_CHECKPOINT") or None)
    except ValidationError as exc:
        raise ValueError("Invalid ML configuration") from exc


def select_device(device: Literal["cpu", "auto", "cuda"]) -> str:
    if device == "cpu":
        return "cpu"
    import torch
    available = torch.cuda.is_available()
    if device == "cuda" and not available:
        raise RuntimeError("CUDA was requested but is unavailable")
    return "cuda" if available else "cpu"
