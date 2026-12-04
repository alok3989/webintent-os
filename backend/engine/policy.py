from typing import Any, Dict
from sqlalchemy.orm import Session

from models import Payment

ANALYST_REFUND_LIMIT_INR = 5000.0
VALID_ROLES = {"Viewer", "Analyst", "Admin"}


def _normalize_role(role: str) -> str:
    cleaned = (role or "").strip().lower()
    for valid in VALID_ROLES:
        if valid.lower() == cleaned:
            return valid
    return role


def validate_step(step: Dict[str, Any], role: str, db: Session) -> Dict[str, Any]:
    """
    Deterministic RBAC + Guardrail validator for a compiled Workflow DAG step.
    Returns { "allowed": bool, "code": str, "reason": str }.
    """
    normalized_role = _normalize_role(role)
    if normalized_role not in VALID_ROLES:
        return {
            "allowed": False,
            "code": "INVALID_ROLE",
            "reason": f"Unknown role '{role}'. Expected one of Viewer, Analyst, Admin.",
        }

    action = step.get("action")
    params = step.get("params") or {}

    if action == "issue_refund":
        if normalized_role == "Viewer":
            return {
                "allowed": False,
                "code": "PERMISSION_DENIED",
                "reason": "Viewer role is read-only and cannot issue refunds.",
            }

        payment_id = params.get("payment_id")
        if not payment_id:
            return {
                "allowed": False,
                "code": "MISSING_PAYMENT_ID",
                "reason": "Refund step requires a target payment_id.",
            }

        payment = db.query(Payment).filter(Payment.id == payment_id).first()
        if payment is None:
            return {
                "allowed": False,
                "code": "PAYMENT_NOT_FOUND",
                "reason": f"Payment '{payment_id}' does not exist.",
            }

        if normalized_role == "Analyst" and payment.amount > ANALYST_REFUND_LIMIT_INR:
            return {
                "allowed": False,
                "code": "AMOUNT_LIMIT_EXCEEDED",
                "reason": "Analyst refund limit (₹5,000) exceeded. Requires Admin approval.",
            }

    return {
        "allowed": True,
        "code": "ALLOWED",
        "reason": f"Action '{action}' permitted for role '{normalized_role}'.",
    }
