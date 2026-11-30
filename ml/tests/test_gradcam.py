import gc
import io
import tracemalloc
import weakref

import cv2
import numpy as np
import pytest
import torch
from PIL import Image

from retinagrade_ml.gradcam import explain, gradient_cam, map_to_original, _normalized_cam, ExplanationFailure
from retinagrade_ml.preprocessing import PreprocessConfig, inference_preprocess
from retinagrade_ml.training import make_model


class GradientFixture(torch.nn.Module):
    """Synthetic test model with genuine, predictable convolution gradients."""
    def __init__(self):
        super().__init__()
        self.features=torch.nn.Sequential(*([torch.nn.Identity() for _ in range(8)] + [torch.nn.Sequential(torch.nn.Conv2d(3,2,1,bias=False),torch.nn.ReLU())]))
        self.classifier=torch.nn.Linear(2,5,bias=False)
        with torch.no_grad():
            self.features[8][0].weight.fill_(.1)
            self.classifier.weight.fill_(0); self.classifier.weight[2].fill_(1)
    def forward(self,x): return self.classifier(self.features(x).mean((2,3)))


def data(orientation=1):
    array=np.full((80,120,3),100,np.uint8); array[20:40,30:50]=240
    exif=Image.Exif(); exif[274]=orientation
    buffer=io.BytesIO(); Image.fromarray(array).save(buffer,format="PNG",exif=exif); return buffer.getvalue()


def test_real_gradients_frozen_weights_and_failure_separation():
    model=GradientFixture()
    for p in model.parameters(): p.requires_grad_(False)
    config=PreprocessConfig(size=64,weights="EfficientNet_B0_Weights.IMAGENET1K_V1")
    result=explain(model,data(),config)
    assert result["grade"] == 2 and result["explanation"] is not None
    assert model.training and not model.features[8][0]._forward_hooks
    assert all(p.grad is None for p in model.parameters())
    with torch.no_grad(): assert explain(model,data(),config)["explanation"] is not None
    with torch.inference_mode():
        failed=explain(model,data(),config)
    assert failed["grade"]==2 and failed["explanation"] is None and failed["explanation_failure"]=="EXPLANATION_GRADIENT_CONTEXT"
    with torch.no_grad(): model.classifier.weight.zero_()
    failed=explain(model,data(),config)
    assert failed["grade"]==0 and failed["explanation_failure"]=="EXPLANATION_DEGENERATE"


def test_nonfinite_and_hook_cleanup_on_exception():
    with pytest.raises(ExplanationFailure,match="NONFINITE"):
        _normalized_cam(torch.full((1,2,3,3),float("nan")),torch.ones(1,2,3,3))
    model=GradientFixture()
    with pytest.raises(ExplanationFailure): gradient_cam(model,torch.ones(3,32,32),4)
    assert len(model.features[8][0]._forward_hooks)==0


@pytest.mark.parametrize("orientation",range(1,9))
def test_inverse_alignment_and_padding_mask(orientation):
    _,meta=inference_preprocess(data(orientation),PreprocessConfig(size=64))
    point=np.asarray(meta["original_to_input"]) @ [40,30,1]
    cam=np.zeros((64,64),np.float32); cv2.circle(cam,(round(point[0]),round(point[1])),3,1,-1)
    heat,valid=map_to_original(cam,meta)
    assert heat.shape==(80,120) and valid[30,40]
    y,x=np.unravel_index(np.argmax(heat),heat.shape)
    assert abs(x-40)<8 and abs(y-30)<8
    left,top,right,bottom=meta["padding"]
    only_padding=np.ones((64,64),np.float32); only_padding[top:64-bottom,left:64-right]=0
    masked,_=map_to_original(only_padding,meta)
    assert masked.max()==0


def test_repeated_calls_release_graphs_and_hooks():
    model=GradientFixture(); config=PreprocessConfig(size=64)
    refs=[]
    def observe(_m,_args,output): refs.append(weakref.ref(output))
    observer=model.features[8][0].register_forward_hook(observe)
    explain(model,data(),config); refs.clear(); gc.collect(); tracemalloc.start(); start=tracemalloc.get_traced_memory()[0]
    for _ in range(30):
        result=explain(model,data(),config); assert result["explanation"] is not None
        del result
    gc.collect(); end=tracemalloc.get_traced_memory()[0]; tracemalloc.stop()
    assert all(ref() is None for ref in refs)
    assert len(model.features[8][0]._forward_hooks)==1
    assert end-start<2_000_000
    observer.remove()


def test_efficientnet_actual_architecture_gradient_path():
    torch.set_num_threads(1); model=make_model(False); model.eval()
    for p in model.parameters(): p.requires_grad_(False)
    # Random model is only an architecture/gradient check, never a clinical result.
    x=torch.randn(3,64,64)
    with torch.no_grad(): grade=int(model(x.unsqueeze(0)).argmax())
    try: gradient_cam(model,x,grade)
    except ExplanationFailure as error: assert error.code=="EXPLANATION_DEGENERATE"
    assert not model.features[8][0]._forward_hooks
    assert all(p.grad is None for p in model.parameters())


def test_crop_support_excludes_removed_borders():
    image=np.zeros((120,160,3),np.uint8); cv2.circle(image,(80,60),53,(130,130,130),-1)
    buffer=io.BytesIO(); Image.fromarray(image).save(buffer,format="PNG")
    _,meta=inference_preprocess(buffer.getvalue(),PreprocessConfig(size=64))
    assert not meta["crop_fallback"]
    heat,valid=map_to_original(np.ones((64,64),np.float32),meta)
    assert valid[60,80] and not valid[60,0] and heat[60,0]==0


def test_efficientnet_repeated_calls_do_not_retain_tensors():
    torch.set_num_threads(1); model=make_model(False); model.eval(); refs=[]
    observer=model.features[8][0].register_forward_hook(lambda m,args,out: refs.append(weakref.ref(out)))
    for _ in range(10):
        result=explain(model,data(),PreprocessConfig(size=64,weights="EfficientNet_B0_Weights.IMAGENET1K_V1"))
        assert result["explanation_failure"] in {None,"EXPLANATION_DEGENERATE"}
        del result
    gc.collect(); assert all(ref() is None for ref in refs)
    assert len(model.features[8][0]._forward_hooks)==1
    observer.remove()


def test_checkpoint_validation_rejects_smoke_and_checksum(tmp_path):
    import hashlib
    from retinagrade_ml.gradcam import load_checkpoint
    from retinagrade_ml.classes import CLASS_NAMES
    from retinagrade_ml.preprocessing import VERSION
    path=tmp_path/"synthetic.pt"
    torch.save({"schema":"retinagrade.training.v1","class_names":list(CLASS_NAMES),"preprocessing_version":VERSION,"config":{"smoke":True}},path)
    with pytest.raises(ValueError,match="checksum"): load_checkpoint(path,"bad")
    with pytest.raises(ValueError,match="synthetic"): load_checkpoint(path,hashlib.sha256(path.read_bytes()).hexdigest())
