import json
from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy.orm import Session

from database import get_db
from engine.compiler import PromptInjectionError, WorkflowPlanSchema, compile_intent
from engine.executor import execute_plan
from security import rate_limit_intent, record_audit_log, verify_plan_signature

router = APIRouter(prefix="/api/intent", tags=["intent"])


class IntentPlanRequest(BaseModel):
    query: str = Field(
        ...,
        min_length=1,
        max_length=300,
        description="Natural language operator intent (max 300 chars)",
    )


class IntentExecuteRequest(BaseModel):
    plan: Dict[str, Any]
    role: str = Field(..., description="Operator role: Viewer, Analyst, or Admin")
    simulate_failure: bool = Field(
        default=False,
        description="Simulate a 503 Gateway Timeout + retry + rollback on issue_refund",
    )


@router.post("/plan", dependencies=[Depends(rate_limit_intent)])
def plan_intent(
    payload: IntentPlanRequest,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Compile a natural language query into a signed, schema-validated Workflow DAG."""
    try:
        return compile_intent(payload.query)
    except PromptInjectionError as exc:
        record_audit_log(
            db,
            intent_id="int_blocked",
            raw_query=payload.query,
            role="System",
            plan_json="{}",
            status="BLOCKED",
            state_diff_json=json.dumps(
                {
                    "blocked_reason": {
                        "code": "PROMPT_INJECTION_DETECTED",
                        "reason": exc.reason,
                    }
                }
            ),
        )
        raise HTTPException(
            status_code=400,
            detail={
                "code": "PROMPT_INJECTION_DETECTED",
                "message": exc.reason,
            },
        ) from exc


@router.post("/execute", dependencies=[Depends(rate_limit_intent)])
def execute_intent(
    payload: IntentExecuteRequest,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Verify HMAC signature & DAG schema, then execute with RBAC checks and chained audit logging."""
    if not verify_plan_signature(payload.plan):
        intent_id = str(payload.plan.get("intent_id") or "int_tampered")
        raw_query = str(payload.plan.get("raw_query") or "")
        record_audit_log(
            db,
            intent_id=intent_id,
            raw_query=raw_query,
            role=payload.role,
            plan_json=json.dumps(payload.plan),
            status="BLOCKED",
            state_diff_json=json.dumps(
                {
                    "blocked_reason": {
                        "code": "PLAN_TAMPERED",
                        "reason": "Workflow plan HMAC-SHA256 signature is missing or invalid.",
                    }
                }
            ),
        )
        raise HTTPException(
            status_code=403,
            detail={
                "code": "PLAN_TAMPERED",
                "message": "Workflow plan signature verification failed.",
            },
        )

    try:
        WorkflowPlanSchema.model_validate(payload.plan)
    except ValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail={
                "code": "INVALID_WORKFLOW_SCHEMA",
                "message": "Workflow plan failed strict schema validation.",
            },
        ) from exc

    try:
        return execute_plan(
            plan=payload.plan,
            role=payload.role,
            simulate_failure=payload.simulate_failure,
            db=db,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
