import hashlib
import hmac
import json
import math
import os
import secrets
import threading
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Any, Deque, Dict, Optional

from dotenv import load_dotenv
from fastapi import HTTPException, Request
from sqlalchemy.orm import Session
from starlette.middleware.base import BaseHTTPMiddleware

from models import AuditLog

_ENV_PATH = Path(__file__).resolve().parent / ".env"
load_dotenv(_ENV_PATH, override=False)

_SIGNING_SECRET = (
    os.getenv("PLAN_SIGNING_SECRET", "").strip() or secrets.token_hex(32)
)

GENESIS_HASH = "0" * 64

_SECURITY_HEADERS: tuple[tuple[str, str], ...] = (
    ("X-Content-Type-Options", "nosniff"),
    ("X-Frame-Options", "DENY"),
    ("Referrer-Policy", "strict-origin-when-cross-origin"),
    ("Permissions-Policy", "camera=(), microphone=(), geolocation=()"),
)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Attach hardened security headers to all HTTP responses."""

    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        for header_name, header_value in _SECURITY_HEADERS:
            response.headers[header_name] = header_value
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter keyed by client IP."""

    def __init__(self, max_requests: int = 20, window_seconds: int = 60) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._buckets: Dict[str, Deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, client_key: str) -> Optional[int]:
        """
        Record a request for client_key.
        Returns None if allowed, or retry_after seconds if rate limit is exceeded.
        """
        now = time.monotonic()
        cutoff = now - self.window_seconds

        with self._lock:
            bucket = self._buckets[client_key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= self.max_requests:
                oldest = bucket[0]
                retry_after = max(1, int(math.ceil(self.window_seconds - (now - oldest))))
                return retry_after

            bucket.append(now)
            return None


_intent_rate_limiter = SlidingWindowRateLimiter(max_requests=20, window_seconds=60)


def rate_limit_intent(request: Request) -> None:
    """FastAPI dependency enforcing 20 req/min sliding-window limit per client IP."""
    forwarded_for = request.headers.get("x-forwarded-for", "").strip()
    if forwarded_for:
        client_ip = forwarded_for.split(",")[0].strip()
    elif request.client and request.client.host:
        client_ip = request.client.host
    else:
        client_ip = "unknown"

    retry_after = _intent_rate_limiter.check(client_ip)
    if retry_after is not None:
        raise HTTPException(
            status_code=429,
            detail="Rate limit exceeded for intent engine. Please retry shortly.",
            headers={"Retry-After": str(retry_after)},
        )


def canonicalize_plan(plan: Dict[str, Any]) -> bytes:
    """Return deterministic canonical JSON bytes for a workflow plan excluding its signature."""
    unsigned_plan = {k: v for k, v in plan.items() if k != "plan_signature"}
    return json.dumps(
        unsigned_plan,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")


def sign_plan(plan: Dict[str, Any]) -> str:
    """Compute an HMAC-SHA256 signature over the canonicalized workflow plan."""
    return hmac.new(
        _SIGNING_SECRET.encode("utf-8"),
        canonicalize_plan(plan),
        hashlib.sha256,
    ).hexdigest()


def verify_plan_signature(plan: Dict[str, Any]) -> bool:
    """Verify the workflow plan's HMAC-SHA256 signature using constant-time comparison."""
    signature = plan.get("plan_signature")
    if not isinstance(signature, str) or not signature:
        return False
    expected = sign_plan(plan)
    return hmac.compare_digest(signature, expected)


def compute_audit_hash(
    prev_hash: str,
    intent_id: str,
    status: str,
    plan_json: str,
    state_diff_json: str,
) -> str:
    """Compute SHA-256 hash linking an audit entry to the previous entry."""
    payload = f"{prev_hash}{intent_id}{status}{plan_json}{state_diff_json}".encode(
        "utf-8"
    )
    return hashlib.sha256(payload).hexdigest()


def record_audit_log(
    db: Session,
    *,
    intent_id: str,
    raw_query: str,
    role: str,
    plan_json: str,
    status: str,
    state_diff_json: str,
) -> AuditLog:
    """Append a tamper-evident SHA-256 chained AuditLog record and commit."""
    latest = db.query(AuditLog).order_by(AuditLog.id.desc()).first()
    prev_hash = latest.entry_hash if latest else GENESIS_HASH
    entry_hash = compute_audit_hash(
        prev_hash=prev_hash,
        intent_id=intent_id,
        status=status,
        plan_json=plan_json,
        state_diff_json=state_diff_json,
    )

    entry = AuditLog(
        intent_id=intent_id,
        raw_query=raw_query,
        role=role,
        plan_json=plan_json,
        status=status,
        state_diff_json=state_diff_json,
        prev_hash=prev_hash,
        entry_hash=entry_hash,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return entry
