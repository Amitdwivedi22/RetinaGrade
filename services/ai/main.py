"""Health-only skeleton; no model loader or inference endpoint."""
from fastapi import FastAPI
from fastapi.responses import JSONResponse

from retinagrade_ml.config import load_settings, select_device

settings = load_settings()
device = select_device(settings.device)
app = FastAPI(title="RetinaGrade AI skeleton")


@app.get("/health/live")
def live():
    return {"status": "alive"}


@app.get("/health/ready")
def ready():
    return JSONResponse(status_code=503, content={"status": "unavailable", "reason": "MODEL_NOT_CONFIGURED"})
