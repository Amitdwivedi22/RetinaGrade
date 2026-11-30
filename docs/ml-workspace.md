# Machine-learning workspace

This is a research workspace with local dataset preparation. No dataset, model loader, training, evaluation, inference endpoint, or clinical prediction is included. The Next.js inference client and worker remain disconnected. Class positions 0–4 map to No DR, Mild DR, Moderate DR, Severe DR, and Proliferative DR.

Install Python 3.10–3.12 and `uv`, then from the repository root:

```bash
uv sync --project ml --locked
uv run --project ml pytest ml/tests
uv run --project ml retinagrade-validate --help
uv run --project ml retinagrade-train --help
uv run --project ml retinagrade-evaluate --help
uv run --project ml uvicorn main:app --app-dir services/ai --host 127.0.0.1 --port 8000
```

`GET /health/live` returns 200; `GET /health/ready` returns 503 `MODEL_NOT_CONFIGURED` even when a checkpoint path is set. An actual checkpoint must be installed **and validated by a future model loader** before readiness can become true. The scaffold does not expose `/v1/infer` or authenticate inference requests; do not expose it as a production service.

Set `RETINAGRADE_DEVICE` to `cpu` (default), `auto`, or `cuda`. Explicit CUDA fails if unavailable. `RETINAGRADE_CHECKPOINT` is optional and does not load or validate a checkpoint. `ml/configs/.env.example` documents the variables; export them in the shell before starting, since the application does not read dotenv files automatically.

The lock uses official CPU wheels on Linux and Windows. For an NVIDIA host compatible with CUDA 12.1, use a separate environment from the repository root:

```bash
python3 -m venv ml/.venv-cuda
uv pip install --python ml/.venv-cuda/bin/python torch==2.5.1 torchvision==0.20.1 --index-url https://download.pytorch.org/whl/cu121
uv export --project ml --locked --no-dev --no-hashes --no-emit-project --no-emit-package torch --no-emit-package torchvision -o /tmp/retinagrade-cuda-requirements.txt
uv pip install --python ml/.venv-cuda/bin/python -r /tmp/retinagrade-cuda-requirements.txt
uv pip install --python ml/.venv-cuda/bin/python --no-deps -e ml
uv pip check --python ml/.venv-cuda/bin/python
ml/.venv-cuda/bin/python -c 'import torch; print(torch.cuda.is_available())'
ml/.venv-cuda/bin/python -m uvicorn main:app --app-dir services/ai --host 127.0.0.1 --port 8000
```

This CUDA environment is separate from the CPU lock's PyTorch wheels. Its accelerator dependencies are resolved by the official wheel index and are not guaranteed byte-for-byte identical across installations. See the [PyTorch installation matrix](https://docs.pytorch.org/get-started/previous-versions/) and [OpenCV pip guidance](https://docs.opencv.org/doc/doxygen/html/db/dd1/tutorial_py_pip_install.html).

Regenerate the lock with `uv lock --project ml` after reviewing dependency changes. Datasets belong in ignored `ml/data/`; weights belong in ignored `ml/artifacts/`. Do not commit private images or secrets. Training is described in [training](training.md); evaluation is described in [evaluation](evaluation.md). See [IDRiD preparation](idrid-preparation.md) for the dataset-validation command.

Verification on 30 October 2026: the lock resolved and the CPU environment installed on Python 3.10.12; PyTorch, torchvision, OpenCV, scikit-learn and FastAPI imports and `uv pip check` passed. Six workspace tests passed outside the sandbox (the in-sandbox FastAPI test client stalled). Starlette emitted an AnyIO deprecation warning. Python 3.11/3.12 and CUDA environments were not tested in this run. No dataset, trained checkpoint, or actual inference service was used.

See [preprocessing](preprocessing.md) for versioned image transforms and inspection.

See [Grad-CAM](gradcam.md) for offline gradient explanations and their failure policy.
