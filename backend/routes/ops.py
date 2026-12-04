from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy import or_
from sqlalchemy.orm import Session

from database import get_db
from models import AuditLog, GatewayLog, Payment
from seed import seed_database

router = APIRouter(prefix="/api", tags=["ops"])


class PaymentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    order_id: str
    customer_name: str
    amount: float
    status: str
    gateway_error_code: Optional[str] = None
    note: Optional[str] = None
    created_at: datetime


class GatewayLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    payment_id: str
    timestamp: datetime
    level: str
    message: str
    raw_payload: str


class AuditLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    intent_id: str
    raw_query: str
    role: str
    plan_json: str
    status: str
    state_diff_json: str
    created_at: datetime


class ResetResponse(BaseModel):
    status: str
    payments_seeded: int


@router.get("/payments", response_model=List[PaymentOut])
def list_payments(
    status: Optional[str] = Query(default=None, description="Filter by payment status"),
    search: Optional[str] = Query(default=None, description="Search by payment ID, order ID, customer, or error code"),
    min_amount: Optional[float] = Query(default=None, ge=0),
    max_amount: Optional[float] = Query(default=None, ge=0),
    db: Session = Depends(get_db),
):
    """List payments with optional status, search, and amount range filters."""
    query = db.query(Payment)

    if status:
        query = query.filter(Payment.status == status.strip().upper())

    if search:
        term = f"%{search.strip()}%"
        query = query.filter(
            or_(
                Payment.id.ilike(term),
                Payment.order_id.ilike(term),
                Payment.customer_name.ilike(term),
                Payment.gateway_error_code.ilike(term),
                Payment.note.ilike(term),
            )
        )

    if min_amount is not None:
        query = query.filter(Payment.amount >= min_amount)

    if max_amount is not None:
        query = query.filter(Payment.amount <= max_amount)

    return query.order_by(Payment.created_at.desc()).all()


@router.get("/payments/{payment_id}/logs", response_model=List[GatewayLogOut])
def get_payment_logs(payment_id: str, db: Session = Depends(get_db)):
    """Return chronological gateway logs for a specific payment."""
    payment = db.query(Payment).filter(Payment.id == payment_id).first()
    if payment is None:
        raise HTTPException(status_code=404, detail=f"Payment '{payment_id}' not found")

    return (
        db.query(GatewayLog)
        .filter(GatewayLog.payment_id == payment_id)
        .order_by(GatewayLog.timestamp.asc(), GatewayLog.id.asc())
        .all()
    )


@router.get("/audit", response_model=List[AuditLogOut])
def list_audit_logs(db: Session = Depends(get_db)):
    """Return audit logs ordered newest first."""
    return (
        db.query(AuditLog)
        .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .all()
    )


@router.post("/reset", response_model=ResetResponse)
def reset_database(db: Session = Depends(get_db)):
    """Reset the database to the initial seed state for clean demos."""
    count = seed_database(db, force=True)
    return ResetResponse(status="reset", payments_seeded=count)
