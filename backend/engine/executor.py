import csv
import io
import json
from typing import Any, Dict, List, Optional

from sqlalchemy import or_
from sqlalchemy.orm import Session

from engine.policy import ANALYST_REFUND_LIMIT_INR, validate_step
from models import GatewayLog, Payment
from security import record_audit_log


def _sanitize_csv_cell(value: Any) -> str:
    """Neutralize spreadsheet formula prefixes to prevent CSV formula injection."""
    text = "" if value is None else str(value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{text}"
    return text


def _serialize_payment(payment: Payment) -> Dict[str, Any]:
    return {
        "id": payment.id,
        "order_id": payment.order_id,
        "customer_name": payment.customer_name,
        "amount": payment.amount,
        "status": payment.status,
        "gateway_error_code": payment.gateway_error_code,
        "note": payment.note,
        "created_at": payment.created_at.isoformat(),
    }


def _query_filtered_payments(params: Dict[str, Any], db: Session) -> List[Payment]:
    query = db.query(Payment)
    status = params.get("status")
    search = params.get("search")
    min_amount = params.get("min_amount")
    max_amount = params.get("max_amount")

    if status:
        query = query.filter(Payment.status == str(status).strip().upper())

    if search:
        term = f"%{str(search).strip()}%"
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
        query = query.filter(Payment.amount >= float(min_amount))

    if max_amount is not None:
        query = query.filter(Payment.amount <= float(max_amount))

    return query.order_by(Payment.created_at.desc()).all()


def _execute_navigate_and_filter(params: Dict[str, Any], db: Session) -> Dict[str, Any]:
    matches = _query_filtered_payments(params, db)
    return {
        "count": len(matches),
        "payments": [_serialize_payment(p) for p in matches],
    }


def _execute_inspect_gateway_logs(params: Dict[str, Any], db: Session) -> Dict[str, Any]:
    payment_id = params.get("payment_id")
    payment = db.query(Payment).filter(Payment.id == payment_id).first()
    if payment is None:
        raise ValueError(f"Payment '{payment_id}' not found")

    logs = (
        db.query(GatewayLog)
        .filter(GatewayLog.payment_id == payment_id)
        .order_by(GatewayLog.timestamp.asc(), GatewayLog.id.asc())
        .all()
    )
    return {
        "payment": _serialize_payment(payment),
        "log_count": len(logs),
        "logs": [
            {
                "id": log.id,
                "timestamp": log.timestamp.isoformat(),
                "level": log.level,
                "message": log.message,
                "raw_payload": json.loads(log.raw_payload),
            }
            for log in logs
        ],
    }


def _execute_check_refund_policy(params: Dict[str, Any], role: str, db: Session) -> Dict[str, Any]:
    payment_id = params.get("payment_id")
    payment = db.query(Payment).filter(Payment.id == payment_id).first()
    if payment is None:
        raise ValueError(f"Payment '{payment_id}' not found")

    max_amount = params.get("max_amount")
    within_query_threshold = True if max_amount is None else payment.amount <= float(max_amount)
    within_analyst_limit = payment.amount <= ANALYST_REFUND_LIMIT_INR

    return {
        "payment_id": payment.id,
        "amount": payment.amount,
        "current_status": payment.status,
        "gateway_error_code": payment.gateway_error_code,
        "query_max_amount": max_amount,
        "within_query_threshold": within_query_threshold,
        "analyst_limit_inr": ANALYST_REFUND_LIMIT_INR,
        "within_analyst_limit": within_analyst_limit,
        "requires_admin_approval": not within_analyst_limit,
        "evaluated_for_role": role,
    }


def _execute_export_report(params: Dict[str, Any], db: Session) -> Dict[str, Any]:
    matches = _query_filtered_payments(params, db)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["id", "order_id", "customer_name", "amount", "status", "gateway_error_code", "created_at"])
    for p in matches:
        writer.writerow([
            _sanitize_csv_cell(p.id),
            _sanitize_csv_cell(p.order_id),
            _sanitize_csv_cell(p.customer_name),
            _sanitize_csv_cell(p.amount),
            _sanitize_csv_cell(p.status),
            _sanitize_csv_cell(p.gateway_error_code or ""),
            _sanitize_csv_cell(p.created_at.isoformat()),
        ])

    return {
        "format": params.get("format", "csv"),
        "row_count": len(matches),
        "filename": "webintent_payments_report.csv",
        "csv_content": buf.getvalue(),
    }


def execute_plan(
    plan: Dict[str, Any],
    role: str,
    simulate_failure: bool,
    db: Session,
) -> Dict[str, Any]:
    """
    Execute a compiled Workflow DAG sequentially with policy checks,
    optional simulated 503 failure & rollback, and persistent AuditLog recording.
    """
    intent_id = str(plan.get("intent_id") or "int_manual")
    raw_query = str(plan.get("raw_query") or "")
    steps = plan.get("steps") or []

    step_results: List[Dict[str, Any]] = []
    before_states: Dict[str, Any] = {}
    after_states: Dict[str, Any] = {}
    mutated_payments: List[Payment] = []

    overall_status = "SUCCESS"
    blocked_reason: Optional[Dict[str, Any]] = None

    for step in steps:
        step_id = step.get("step_id")
        action = step.get("action")
        params = step.get("params") or {}
        ui_effect = step.get("ui_effect") or {}

        policy_check = validate_step(step, role, db)
        if not policy_check["allowed"]:
            overall_status = "BLOCKED"
            blocked_reason = policy_check
            step_results.append(
                {
                    "step_id": step_id,
                    "action": action,
                    "label": step.get("label"),
                    "status": "BLOCKED",
                    "policy": policy_check,
                    "ui_effect": ui_effect,
                    "output": None,
                    "error": policy_check["reason"],
                }
            )
            break

        if action == "navigate_and_filter":
            output = _execute_navigate_and_filter(params, db)
            step_results.append(
                {
                    "step_id": step_id,
                    "action": action,
                    "label": step.get("label"),
                    "status": "SUCCESS",
                    "policy": policy_check,
                    "ui_effect": ui_effect,
                    "output": output,
                }
            )

        elif action == "inspect_gateway_logs":
            output = _execute_inspect_gateway_logs(params, db)
            step_results.append(
                {
                    "step_id": step_id,
                    "action": action,
                    "label": step.get("label"),
                    "status": "SUCCESS",
                    "policy": policy_check,
                    "ui_effect": ui_effect,
                    "output": output,
                }
            )

        elif action == "check_refund_policy":
            output = _execute_check_refund_policy(params, role, db)
            step_results.append(
                {
                    "step_id": step_id,
                    "action": action,
                    "label": step.get("label"),
                    "status": "SUCCESS",
                    "policy": policy_check,
                    "ui_effect": ui_effect,
                    "output": output,
                }
            )

        elif action == "export_report":
            output = _execute_export_report(params, db)
            step_results.append(
                {
                    "step_id": step_id,
                    "action": action,
                    "label": step.get("label"),
                    "status": "SUCCESS",
                    "policy": policy_check,
                    "ui_effect": ui_effect,
                    "output": output,
                }
            )

        elif action == "issue_refund":
            payment_id = params.get("payment_id")
            payment = db.query(Payment).filter(Payment.id == payment_id).first()
            if payment is None:
                raise ValueError(f"Payment '{payment_id}' not found")

            # Idempotency & Double-Refund Guard
            if payment.status == "REFUNDED":
                double_refund_policy = {
                    "allowed": False,
                    "code": "ALREADY_REFUNDED",
                    "reason": f"Payment '{payment.id}' is already REFUNDED. Duplicate refund blocked.",
                }
                overall_status = "BLOCKED"
                blocked_reason = double_refund_policy
                step_results.append(
                    {
                        "step_id": step_id,
                        "action": action,
                        "label": step.get("label"),
                        "status": "BLOCKED",
                        "policy": double_refund_policy,
                        "ui_effect": ui_effect,
                        "output": None,
                        "error": double_refund_policy["reason"],
                    }
                )
                break

            original_status = payment.status
            original_note = payment.note
            before_states[payment.id] = {
                "status": original_status,
                "note": original_note,
                "amount": payment.amount,
            }

            if simulate_failure:
                # Optimistic mutation followed by 503 Gateway Timeout, retry, and clean rollback
                payment.status = "REFUNDED"
                db.flush()

                attempts = [
                    {
                        "attempt": 1,
                        "http_status": 503,
                        "error": "GATEWAY_TIMEOUT",
                        "message": "503 Service Unavailable: Upstream PSP refund endpoint timed out",
                    },
                    {
                        "attempt": 2,
                        "http_status": 503,
                        "error": "GATEWAY_TIMEOUT_RETRY_EXHAUSTED",
                        "message": "Retry #1 failed with 503 Gateway Timeout; initiating compensating rollback",
                    },
                ]

                payment.status = original_status
                payment.note = original_note
                db.add(
                    GatewayLog(
                        payment_id=payment.id,
                        level="ERROR",
                        message="Simulated 503 Gateway Timeout during refund; retry exhausted and status rolled back",
                        raw_payload=json.dumps(
                            {
                                "event": "refund.rolled_back",
                                "intent_id": intent_id,
                                "attempts": attempts,
                                "restored_status": original_status,
                            }
                        ),
                    )
                )
                db.commit()
                db.refresh(payment)

                after_states[payment.id] = {
                    "status": payment.status,
                    "note": payment.note,
                    "amount": payment.amount,
                    "attempted_status": "REFUNDED",
                    "rolled_back": True,
                }
                mutated_payments.append(payment)
                overall_status = "ROLLED_BACK"
                step_results.append(
                    {
                        "step_id": step_id,
                        "action": action,
                        "label": step.get("label"),
                        "status": "ROLLED_BACK",
                        "policy": policy_check,
                        "ui_effect": ui_effect,
                        "output": {
                            "payment": _serialize_payment(payment),
                            "attempts": attempts,
                            "rollback_restored_status": original_status,
                        },
                        "error": "503 Gateway Timeout after retry; transaction rolled back cleanly.",
                    }
                )
                break

            payment.status = "REFUNDED"
            reason = params.get("reason") or "Refunded via Intent Execution Engine"
            payment.note = f"Refunded by {role} ({intent_id}): {reason}"
            db.add(
                GatewayLog(
                    payment_id=payment.id,
                    level="INFO",
                    message=f"Refund issued via Intent Engine ({role})",
                    raw_payload=json.dumps(
                        {
                            "event": "refund.executed",
                            "intent_id": intent_id,
                            "role": role,
                            "previous_status": original_status,
                            "new_status": "REFUNDED",
                            "amount": payment.amount,
                            "reason": reason,
                        }
                    ),
                )
            )
            db.commit()
            db.refresh(payment)

            after_states[payment.id] = {
                "status": payment.status,
                "note": payment.note,
                "amount": payment.amount,
            }
            mutated_payments.append(payment)
            step_results.append(
                {
                    "step_id": step_id,
                    "action": action,
                    "label": step.get("label"),
                    "status": "SUCCESS",
                    "policy": policy_check,
                    "ui_effect": ui_effect,
                    "output": {
                        "payment": _serialize_payment(payment),
                        "previous_status": original_status,
                        "new_status": payment.status,
                    },
                }
            )

        else:
            overall_status = "BLOCKED"
            blocked_reason = {
                "allowed": False,
                "code": "UNSUPPORTED_ACTION",
                "reason": f"Unsupported action '{action}'.",
            }
            step_results.append(
                {
                    "step_id": step_id,
                    "action": action,
                    "label": step.get("label"),
                    "status": "BLOCKED",
                    "policy": blocked_reason,
                    "ui_effect": ui_effect,
                    "output": None,
                    "error": blocked_reason["reason"],
                }
            )
            break

    state_diff: Dict[str, Any] = {
        "before": before_states,
        "after": after_states,
    }
    if blocked_reason is not None:
        state_diff["blocked_reason"] = blocked_reason

    audit_entry = record_audit_log(
        db,
        intent_id=intent_id,
        raw_query=raw_query,
        role=role,
        plan_json=json.dumps(plan),
        status=overall_status,
        state_diff_json=json.dumps(state_diff),
    )

    return {
        "intent_id": intent_id,
        "raw_query": raw_query,
        "role": role,
        "status": overall_status,
        "blocked_reason": blocked_reason,
        "audit_log_id": audit_entry.id,
        "prev_hash": audit_entry.prev_hash,
        "entry_hash": audit_entry.entry_hash,
        "state_diff": state_diff,
        "steps": step_results,
        "updated_payments": [_serialize_payment(p) for p in mutated_payments],
    }
