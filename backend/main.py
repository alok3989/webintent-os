import os
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from database import Base, SessionLocal, engine
from routes import intent, ops
from seed import seed_database

load_dotenv()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Create database tables and seed initial data on startup."""
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        seed_database(db, force=False)
    finally:
        db.close()
    yield


app = FastAPI(
    title="WebIntentOS Backend",
    description="FinTech Operations Console driven by an Intent Execution Engine",
    version="0.1.0",
    lifespan=lifespan,
)

_cors_origins = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(ops.router)
app.include_router(intent.router)


@app.get("/health")
def health_check():
    """Lightweight health check endpoint."""
    return {"status": "ok"}
