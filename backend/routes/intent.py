from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from database import get_db
from engine.compiler import compile_intent
from engine.executor import execute_plan

router = APIRouter(prefix="/api/intent", tags=["intent"])


class IntentPlanRequest(BaseModel):
    query: str = Field(..., min_length=1, description="Natural language operator intent")


class IntentExecuteRequest(BaseModel):
    plan: Dict[str, Any]
    role: str = Field(..., description="Operator role: Viewer, Analyst, or Admin")
    simulate_failure: bool = Field(
        default=False,
        description="Simulate a 503 Gateway Timeout + retry + rollback on issue_refund",
    )


@router.post("/plan")
def plan_intent(payload: IntentPlanRequest) -> Dict[str, Any]:
    """Compile a natural language query into a structured Workflow DAG."""
    return compile_intent(payload.query)


@router.post("/execute")
def execute_intent(
    payload: IntentExecuteRequest,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Execute a compiled Workflow DAG with RBAC policy checks and audit logging."""
    try:
        return execute_plan(
            plan=payload.plan,
            role=payload.role,
            simulate_failure=payload.simulate_failure,
            db=db,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
