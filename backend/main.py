import inspect
import os
import sys
from contextlib import asynccontextmanager

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import inspect as sa_inspect

from database import Base, SessionLocal, engine
from models import AuditLog
from routes import intent, ops
from security import SecurityHeadersMiddleware
from seed import seed_database

load_dotenv()

_db_initialized = False


def ensure_db_initialized() -> None:
    """Create tables (migrating audit_logs if schema changed) and seed initial data once per process."""
    global _db_initialized
    if _db_initialized:
        return
    inspector = sa_inspect(engine)
    if inspector.has_table("audit_logs"):
        existing_cols = {col["name"] for col in inspector.get_columns("audit_logs")}
        if not {"prev_hash", "entry_hash"}.issubset(existing_cols):
            AuditLog.__table__.drop(bind=engine)
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        seed_database(db, force=False)
        _db_initialized = True
    finally:
        db.close()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Create database tables and seed initial data on startup."""
    ensure_db_initialized()
    yield


_fastapi_kwargs = {
    "title": "WebIntentOS Backend",
    "description": "FinTech Operations Console driven by an Intent Execution Engine",
    "version": "0.1.0",
    "lifespan": lifespan,
}
if "telemetry" in inspect.signature(FastAPI.__init__).parameters:
    _fastapi_kwargs["telemetry"] = {
        "tracing": False,
        "metrics": False,
        "logs": False,
        "operation_spans": False,
    }

app = FastAPI(**_fastapi_kwargs)

app.add_middleware(SecurityHeadersMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Accept"],
)


@app.middleware("http")
async def _init_db_middleware(request: Request, call_next):
    ensure_db_initialized()
    return await call_next(request)


app.include_router(ops.router)
app.include_router(intent.router)


@app.get("/health")
@app.get("/api/health")
def health_check():
    """Lightweight health check endpoint."""
    return {"status": "ok"}
