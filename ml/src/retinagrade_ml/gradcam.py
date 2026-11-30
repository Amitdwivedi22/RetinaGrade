"""Offline Grad-CAM with explicit nullable-explanation results."""
import argparse
import hashlib
import io
import json
from pathlib import Path

import cv2
import numpy as np
import torch
from PIL import Image
from torch import nn

from .classes import CLASS_NAMES
from .preprocessing import PreprocessConfig, VERSION, inference_preprocess
from .training import make_model

METHOD = "retinagrade.gradcam.v1"
TARGET = "features.8.0"


class ExplanationFailure(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def _normalized_cam(activation, gradient):
    if activation.ndim != 4 or gradient.shape != activation.shape or not torch.isfinite(activation).all() or not torch.isfinite(gradient).all():
        raise ExplanationFailure("EXPLANATION_NONFINITE")
    cam = torch.relu((gradient.mean(dim=(2,3), keepdim=True) * activation).sum(dim=1))[0]
    if not torch.isfinite(cam).all(): raise ExplanationFailure("EXPLANATION_NONFINITE")
    low, high = cam.min(), cam.max()
    if float(high-low) <= 1e-12:
        raise ExplanationFailure("EXPLANATION_DEGENERATE")
    return ((cam-low)/(high-low)).detach().cpu().numpy().copy()


def gradient_cam(model, tensor, grade):
    """Use autograd without parameter-gradient accumulation or persistent hooks."""
    if torch.is_inference_mode_enabled(): raise ExplanationFailure("EXPLANATION_GRADIENT_CONTEXT")
    try:
        target = model.features[8][0]
    except (AttributeError, IndexError, TypeError):
        raise ExplanationFailure("EXPLANATION_LAYER_UNAVAILABLE") from None
    if not isinstance(target, nn.Conv2d): raise ExplanationFailure("EXPLANATION_LAYER_UNAVAILABLE")
    captured = []
    handle = target.register_forward_hook(lambda _module, _args, output: captured.append(output))
    try:
        with torch.enable_grad():
            x = tensor.detach().clone().unsqueeze(0).requires_grad_(True)
            logits = model(x)
            if logits.shape != (1,5) or not torch.isfinite(logits).all(): raise ExplanationFailure("EXPLANATION_NONFINITE")
            if int(logits.argmax(1).item()) != grade: raise ExplanationFailure("EXPLANATION_PREDICTION_CHANGED")
            if len(captured) != 1: raise ExplanationFailure("EXPLANATION_GRADIENT_UNAVAILABLE")
            gradient, = torch.autograd.grad(logits[0,grade], captured[0], retain_graph=False, create_graph=False, allow_unused=True)
            if gradient is None: raise ExplanationFailure("EXPLANATION_GRADIENT_UNAVAILABLE")
            return _normalized_cam(captured[0], gradient)
    except ExplanationFailure:
        raise
    except RuntimeError:
        raise ExplanationFailure("EXPLANATION_GRADIENT_UNAVAILABLE") from None
    finally:
        handle.remove()
        captured.clear()


def map_to_original(cam, metadata):
    """Map input-space heatmap to pre-EXIF original pixel centers; discard padding."""
    if metadata.get("version") != VERSION or metadata.get("augmentation") is not None:
        raise ExplanationFailure("EXPLANATION_GEOMETRY_INVALID")
    size = metadata["config"]["size"]
    width, height = metadata["original_size"]
    if max(width,height) > 12000 or width*height > 40_000_000 or min(width,height) < 1: raise ExplanationFailure("EXPLANATION_GEOMETRY_INVALID")
    inverse = np.asarray(metadata["input_to_original"], dtype=np.float64)
    if inverse.shape != (3,3) or not np.isfinite(inverse).all(): raise ExplanationFailure("EXPLANATION_GEOMETRY_INVALID")
    if cam.ndim != 2 or not np.isfinite(cam).all() or cam.min() < 0 or cam.max() > 1: raise ExplanationFailure("EXPLANATION_NONFINITE")
    left, top, right, bottom = metadata["padding"]
    mask = np.zeros((size,size),dtype=np.uint8); mask[top:size-bottom,left:size-right] = 1
    input_cam = cv2.resize(cam.astype(np.float32),(size,size), interpolation=cv2.INTER_LINEAR) * mask
    heat = cv2.warpPerspective(input_cam,inverse,(width,height),flags=cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT)
    valid = cv2.warpPerspective(mask,inverse,(width,height),flags=cv2.INTER_NEAREST,borderMode=cv2.BORDER_CONSTANT).astype(bool)
    heat = np.clip(heat,0,1); heat[~valid] = 0
    if not np.isfinite(heat).all(): raise ExplanationFailure("EXPLANATION_NONFINITE")
    return heat, valid


def explain(model, data, config):
    tensor, metadata = inference_preprocess(data,config)
    parameter = next(model.parameters()); tensor = tensor.to(parameter.device)
    states = [(module,module.training) for module in model.modules()]
    model.eval()
    try:
        # Classification is deliberately independent of the Grad-CAM graph.
        with torch.no_grad():
            logits = model(tensor.unsqueeze(0))
            if logits.shape != (1,5) or not torch.isfinite(logits).all(): raise ValueError("Classification returned invalid logits")
            probs = torch.softmax(logits.double(),dim=1)[0].cpu().tolist()
            grade = int(logits.argmax(1).item())
        result = {"grade":grade,"probabilities":probs,"probability_calibration":"uncalibrated","preprocessing":metadata,"method":METHOD,"target_layer":TARGET,"explanation":None,"explanation_failure":None}
        try:
            cam = gradient_cam(model,tensor,grade)
            heat, valid = map_to_original(cam,metadata)
            if not valid.any() or float(heat.max()) <= 1e-12: raise ExplanationFailure("EXPLANATION_DEGENERATE")
            # Decode again without EXIF transpose: outputs use original pixel coordinates.
            with Image.open(io.BytesIO(data)) as source: original = np.asarray(source.convert("RGB")).copy()
            color = cv2.cvtColor(cv2.applyColorMap(np.uint8(heat*255),cv2.COLORMAP_JET),cv2.COLOR_BGR2RGB)
            overlay = original.copy()
            alpha = .4 * heat[valid, None]
            overlay[valid] = np.uint8((1-alpha)*original[valid] + alpha*color[valid])
            result["explanation"] = {"heatmap":heat,"valid_mask":valid,"overlay":overlay}
        except ExplanationFailure as exc:
            result["explanation_failure"] = exc.code
        except (RuntimeError, ValueError, KeyError, TypeError, cv2.error):
            result["explanation_failure"] = "EXPLANATION_FAILED"
        return result
    finally:
        for module, training in states: module.training = training


def load_checkpoint(path, expected_sha):
    path=Path(path)
    digest=hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != expected_sha: raise ValueError("Checkpoint checksum mismatch")
    checkpoint=torch.load(path,map_location="cpu",weights_only=True)
    if checkpoint.get("schema") != "retinagrade.training.v1" or checkpoint.get("class_names") != list(CLASS_NAMES) or checkpoint.get("preprocessing_version") != VERSION or checkpoint["config"].get("smoke"):
        raise ValueError("Unsupported or synthetic checkpoint")
    config=PreprocessConfig(**checkpoint["preprocessing"])
    if config.augment or config.weights != "EfficientNet_B0_Weights.IMAGENET1K_V1" or config.fingerprint != checkpoint["preprocessing_fingerprint"]: raise ValueError("Preprocessing mismatch")
    model=make_model(False); model.load_state_dict(checkpoint["model"],strict=True); model.eval()
    return model,config,checkpoint["config"]["model_version"]


def main():
    parser=argparse.ArgumentParser(description="Grad-CAM for a trusted RetinaGrade EfficientNet checkpoint")
    parser.add_argument("--checkpoint",type=Path,required=True); parser.add_argument("--checkpoint-sha256",required=True)
    parser.add_argument("--image",type=Path,required=True); parser.add_argument("--output",type=Path,required=True)
    args=parser.parse_args()
    try:
        model,config,version=load_checkpoint(args.checkpoint,args.checkpoint_sha256)
        if args.image.stat().st_size>50*1024*1024: raise ValueError("Image too large")
        result=explain(model,args.image.read_bytes(),config)
        args.output.mkdir(parents=True,mode=0o700,exist_ok=False)
        artifact=result.pop("explanation")
        result.update(model_version=version,checkpoint_sha256=args.checkpoint_sha256,explanation_available=artifact is not None)
        if artifact is not None:
            Image.fromarray(np.uint8(artifact["heatmap"]*255),mode="L").save(args.output/"heatmap.png")
            Image.fromarray(artifact["overlay"]).save(args.output/"overlay.png")
            Image.fromarray(np.uint8(artifact["valid_mask"]*255),mode="L").save(args.output/"valid-mask.png")
        (args.output/"result.json").write_text(json.dumps(result,indent=2,allow_nan=False)+"\n")
    except (OSError,ValueError,RuntimeError,KeyError) as exc:
        parser.exit(2,f"Grad-CAM command failed: {type(exc).__name__}\n")


if __name__ == "__main__": main()
