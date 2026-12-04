from datetime import datetime, timezone
from sqlalchemy import Column, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship

from database import Base


def utc_now() -> datetime:
    """Return current UTC timestamp as a naive datetime for SQLite compatibility."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Payment(Base):
    __tablename__ = "payments"

    id = Column(String, primary_key=True, index=True)
    order_id = Column(String, index=True, nullable=False)
    customer_name = Column(String, nullable=False)
    amount = Column(Float, nullable=False)
    status = Column(String, index=True, nullable=False)  # CAPTURED | FAILED | REFUNDED | PENDING
    gateway_error_code = Column(String, nullable=True)
    note = Column(String, nullable=True)
    created_at = Column(DateTime, default=utc_now, nullable=False)

    logs = relationship(
        "GatewayLog",
        back_populates="payment",
        cascade="all, delete-orphan",
        order_by="GatewayLog.timestamp.asc()",
    )


class GatewayLog(Base):
    __tablename__ = "gateway_logs"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    payment_id = Column(
        String,
        ForeignKey("payments.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    timestamp = Column(DateTime, default=utc_now, nullable=False)
    level = Column(String, nullable=False)  # INFO | ERROR
    message = Column(String, nullable=False)
    raw_payload = Column(Text, nullable=False)

    payment = relationship("Payment", back_populates="logs")


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    intent_id = Column(String, index=True, nullable=False)
    raw_query = Column(String, nullable=False)
    role = Column(String, nullable=False)
    plan_json = Column(Text, nullable=False)
    status = Column(String, nullable=False)  # SUCCESS | BLOCKED | ROLLED_BACK
    state_diff_json = Column(Text, nullable=False)
    prev_hash = Column(String(64), nullable=False)
    entry_hash = Column(String(64), nullable=False)
    created_at = Column(DateTime, default=utc_now, nullable=False)
