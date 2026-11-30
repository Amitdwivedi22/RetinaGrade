import io

import cv2
import numpy as np
import pytest
import torch
from PIL import Image

from retinagrade_ml.preprocessing import PreprocessConfig, decode_image, deterministic, inference_preprocess, training_preprocess


def image_bytes(array, fmt="PNG", exif=None):
    buffer = io.BytesIO(); Image.fromarray(array).save(buffer, format=fmt, exif=exif or b""); return buffer.getvalue()


def test_training_inference_identical_and_crop():
    image = np.zeros((120, 160, 3), dtype=np.uint8); cv2.circle(image, (80,60), 53, (120,80,40), -1)
    data = image_bytes(image)
    a, meta = inference_preprocess(data); b, other = training_preprocess(data)
    assert torch.equal(a,b) and meta == other and not meta["crop_fallback"]
    assert meta["crop_box"][0] > 0
    assert a.shape == (3,224,224)


def test_fallback_and_invalid():
    for array in (np.zeros((10, 500, 3), np.uint8), np.full((30,40,3), 100, np.uint8)):
        result, meta = inference_preprocess(image_bytes(array))
        assert meta["crop_fallback"] and torch.isfinite(result).all()
    for data in (b"", b"not an image", b"x" * (50 * 1024 * 1024 + 1)):
        with pytest.raises(ValueError): decode_image(data)
    with pytest.raises(ValueError): PreprocessConfig(size=0)
    with pytest.raises(ValueError): inference_preprocess(image_bytes(np.zeros((40,40,3), np.uint8)), PreprocessConfig(augment=True))


def test_orientation_and_matrix_round_trip():
    array = np.zeros((30,50,3), np.uint8); exif = Image.Exif(); exif[274] = 6
    _, meta = inference_preprocess(image_bytes(array, "JPEG", exif))
    assert meta["original_size"] == [50,30] and meta["oriented_size"] == [30,50]
    forward = np.asarray(meta["original_to_input"]); inverse = np.asarray(meta["input_to_original"])
    for point in ([0,0,1], [49,29,1], [20,10,1]):
        assert np.allclose(inverse @ forward @ point, point)


def test_augmentation_is_seeded_and_geometry_invertible():
    data = image_bytes(np.full((80,100,3),100,np.uint8)); config = PreprocessConfig(augment=True)
    with pytest.raises(ValueError): training_preprocess(data, config)
    a, m = training_preprocess(data, config, 31); b, n = training_preprocess(data, config, 31)
    assert torch.equal(a,b) and m == n
    assert np.allclose(np.asarray(m["input_to_original"]) @ np.asarray(m["original_to_input"]), np.eye(3))


def test_config_fingerprint_and_contrast():
    data = image_bytes(np.full((80,100,3),80,np.uint8))
    a, ma = deterministic(data); b, mb = deterministic(data, PreprocessConfig(contrast=True))
    assert ma["config_fingerprint"] != mb["config_fingerprint"] and not torch.equal(a,b)


@pytest.mark.parametrize("orientation", range(1, 9))
def test_all_exif_orientations_map_pixel_centers(orientation):
    from retinagrade_ml.preprocessing import _orientation_matrix
    original = np.arange(12, dtype=np.uint8).reshape(3,4)
    image = Image.fromarray(original); exif = Image.Exif(); exif[274] = orientation
    buffer = io.BytesIO(); image.save(buffer, format="PNG", exif=exif)
    rgb, size, actual = decode_image(buffer.getvalue())
    assert size == (4,3) and actual == orientation
    transform = _orientation_matrix(orientation, *size)
    for y in range(3):
        for x in range(4):
            mapped = transform @ [x,y,1]
            assert rgb[int(mapped[1]),int(mapped[0]),0] == original[y,x]
