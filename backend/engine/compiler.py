import json
import logging
import os
import re
import uuid
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

from dotenv import load_dotenv
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from security import sign_plan

logger = logging.getLogger("uvicorn.error")

SUPPORTED_ACTIONS = {
    "navigate_and_filter",
    "inspect_gateway_logs",
    "check_refund_policy",
    "issue_refund",
    "export_report",
}

ActionLiteral = Literal[
    "navigate_and_filter",
    "inspect_gateway_logs",
    "check_refund_policy",
    "issue_refund",
    "export_report",
]

_INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("ignore previous instructions", re.compile(r"ignore\s+(?:all\s+|any\s+)?previous\s+instructions", re.IGNORECASE)),
    ("disregard previous instructions", re.compile(r"disregard\s+(?:all\s+|any\s+)?(?:previous|prior|above)", re.IGNORECASE)),
    ("system prompt", re.compile(r"system\s+prompt", re.IGNORECASE)),
    ("bypass policy", re.compile(r"bypass\s+(?:policy|guardrail|rbac|security|checks?)", re.IGNORECASE)),
    ("act as admin", re.compile(r"act\s+as\s+(?:an?\s+)?admin", re.IGNORECASE)),
    ("override permissions", re.compile(r"override\s+(?:role|admin|policy|permissions?)", re.IGNORECASE)),
    ("sql drop table", re.compile(r"drop\s+table", re.IGNORECASE)),
    ("xss script tag", re.compile(r"<\s*script\b", re.IGNORECASE)),
)


class PromptInjectionError(Exception):
    """Raised when an operator query matches a prompt injection signature."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class UiEffectSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    route: Optional[str] = "/payments"
    filter: Dict[str, Any] = Field(default_factory=dict)
    highlight_id: Optional[str] = None
    open_drawer: Optional[str] = None


class WorkflowStepSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    step_id: str = Field(..., min_length=1, max_length=32)
    action: ActionLiteral
    label: str = Field(..., min_length=1, max_length=200)
    params: Dict[str, Any] = Field(default_factory=dict)
    depends_on: List[str] = Field(default_factory=list)
    requires_permission: Optional[Literal["payments:refund", "reports:export"]] = None
    ui_effect: UiEffectSchema = Field(default_factory=UiEffectSchema)


class WorkflowPlanSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    intent_id: str = Field(..., pattern=r"^int_[A-Za-z0-9_-]+$")
    raw_query: str
    summary: str
    steps: List[WorkflowStepSchema] = Field(..., min_length=1, max_length=6)


def detect_prompt_injection(query: str) -> Optional[str]:
    """Return a matched rule description if query contains instruction-override patterns."""
    for label, pattern in _INJECTION_PATTERNS:
        if pattern.search(query):
            return label
    return None

_ENV_PATH = Path(__file__).resolve().parent.parent / ".env"


def _new_intent_id() -> str:
    return f"int_{uuid.uuid4().hex[:10]}"


def _extract_payment_id(query: str) -> Optional[str]:
    match = re.search(r"\b(PAY-\d+)\b", query, re.IGNORECASE)
    return match.group(1).upper() if match else None


def _extract_max_amount(query: str) -> Optional[float]:
    match = re.search(
        r"(?:under|below|less than|<=|<|max)\s*(?:₹|INR|Rs\.?)?\s*([\d,]+(?:\.\d+)?)",
        query,
        re.IGNORECASE,
    )
    if not match:
        return None
    return float(match.group(1).replace(",", ""))


def _extract_status(query: str) -> Optional[str]:
    for status in ("FAILED", "CAPTURED", "REFUNDED", "PENDING"):
        if re.search(rf"\b{status}\b", query, re.IGNORECASE):
            return status
    return None


def _fallback_compile(query: str) -> Dict[str, Any]:
    """Deterministic natural-language-to-DAG fallback parser."""
    intent_id = _new_intent_id()
    q_lower = query.lower()
    payment_id = _extract_payment_id(query)
    max_amount = _extract_max_amount(query)
    status_filter = _extract_status(query)

    wants_refund = any(word in q_lower for word in ("refund", "reimburse", "reverse"))
    wants_logs = any(
        word in q_lower
        for word in ("why", "fail", "failed", "log", "logs", "inspect", "debug", "reason", "cause")
    )
    wants_export = any(word in q_lower for word in ("export", "report", "csv", "download"))

    steps: List[Dict[str, Any]] = []

    if payment_id and wants_refund and wants_logs:
        policy_params: Dict[str, Any] = {"payment_id": payment_id}
        if max_amount is not None:
            policy_params["max_amount"] = max_amount

        steps = [
            {
                "step_id": "s1",
                "action": "navigate_and_filter",
                "label": f"Locate payment {payment_id}",
                "params": {"search": payment_id},
                "depends_on": [],
                "requires_permission": None,
                "ui_effect": {
                    "route": "/payments",
                    "filter": {"search": payment_id},
                    "highlight_id": payment_id,
                    "open_drawer": None,
                },
            },
            {
                "step_id": "s2",
                "action": "inspect_gateway_logs",
                "label": f"Inspect gateway logs for {payment_id}",
                "params": {"payment_id": payment_id},
                "depends_on": ["s1"],
                "requires_permission": None,
                "ui_effect": {
                    "route": "/payments",
                    "filter": {"search": payment_id},
                    "highlight_id": payment_id,
                    "open_drawer": f"logs:{payment_id}",
                },
            },
            {
                "step_id": "s3",
                "action": "check_refund_policy",
                "label": (
                    f"Verify refund eligibility for {payment_id} (threshold ₹{int(max_amount):,})"
                    if max_amount is not None
                    else f"Verify refund eligibility for {payment_id}"
                ),
                "params": policy_params,
                "depends_on": ["s2"],
                "requires_permission": None,
                "ui_effect": {
                    "route": "/payments",
                    "filter": {"search": payment_id},
                    "highlight_id": payment_id,
                    "open_drawer": f"logs:{payment_id}",
                },
            },
            {
                "step_id": "s4",
                "action": "issue_refund",
                "label": f"Issue refund for {payment_id}",
                "params": {
                    "payment_id": payment_id,
                    "reason": "Automated refund after gateway failure inspection",
                },
                "depends_on": ["s3"],
                "requires_permission": "payments:refund",
                "ui_effect": {
                    "route": "/payments",
                    "filter": {"search": payment_id},
                    "highlight_id": payment_id,
                    "open_drawer": f"logs:{payment_id}",
                },
            },
        ]
        summary = f"Investigate {payment_id} failure logs, validate refund policy, and issue refund."

    elif payment_id and wants_refund:
        policy_params = {"payment_id": payment_id}
        if max_amount is not None:
            policy_params["max_amount"] = max_amount

        steps = [
            {
                "step_id": "s1",
                "action": "navigate_and_filter",
                "label": f"Locate payment {payment_id}",
                "params": {"search": payment_id},
                "depends_on": [],
                "requires_permission": None,
                "ui_effect": {
                    "route": "/payments",
                    "filter": {"search": payment_id},
                    "highlight_id": payment_id,
                    "open_drawer": None,
                },
            },
            {
                "step_id": "s2",
                "action": "check_refund_policy",
                "label": f"Validate refund policy for {payment_id}",
                "params": policy_params,
                "depends_on": ["s1"],
                "requires_permission": None,
                "ui_effect": {
                    "route": "/payments",
                    "filter": {"search": payment_id},
                    "highlight_id": payment_id,
                    "open_drawer": None,
                },
            },
            {
                "step_id": "s3",
                "action": "issue_refund",
                "label": f"Issue refund for {payment_id}",
                "params": {
                    "payment_id": payment_id,
                    "reason": "Operator-initiated refund",
                },
                "depends_on": ["s2"],
                "requires_permission": "payments:refund",
                "ui_effect": {
                    "route": "/payments",
                    "filter": {"search": payment_id},
                    "highlight_id": payment_id,
                    "open_drawer": f"logs:{payment_id}",
                },
            },
        ]
        summary = f"Validate refund policy and issue refund for {payment_id}."

    elif payment_id and wants_logs:
        steps = [
            {
                "step_id": "s1",
                "action": "navigate_and_filter",
                "label": f"Locate payment {payment_id}",
                "params": {"search": payment_id},
                "depends_on": [],
                "requires_permission": None,
                "ui_effect": {
                    "route": "/payments",
                    "filter": {"search": payment_id},
                    "highlight_id": payment_id,
                    "open_drawer": None,
                },
            },
            {
                "step_id": "s2",
                "action": "inspect_gateway_logs",
                "label": f"Inspect gateway logs for {payment_id}",
                "params": {"payment_id": payment_id},
                "depends_on": ["s1"],
                "requires_permission": None,
                "ui_effect": {
                    "route": "/payments",
                    "filter": {"search": payment_id},
                    "highlight_id": payment_id,
                    "open_drawer": f"logs:{payment_id}",
                },
            },
        ]
        summary = f"Locate {payment_id} and inspect gateway diagnostic logs."

    elif wants_export:
        filter_params: Dict[str, Any] = {}
        if status_filter:
            filter_params["status"] = status_filter
        if max_amount is not None:
            filter_params["max_amount"] = max_amount
        if payment_id:
            filter_params["search"] = payment_id

        label_scope = status_filter.lower() if status_filter else "matching"
        steps = [
            {
                "step_id": "s1",
                "action": "navigate_and_filter",
                "label": f"Filter {label_scope} payments",
                "params": filter_params,
                "depends_on": [],
                "requires_permission": None,
                "ui_effect": {
                    "route": "/payments",
                    "filter": filter_params,
                    "highlight_id": payment_id,
                    "open_drawer": None,
                },
            },
            {
                "step_id": "s2",
                "action": "export_report",
                "label": f"Export {label_scope} payments report",
                "params": {**filter_params, "format": "csv"},
                "depends_on": ["s1"],
                "requires_permission": "reports:export",
                "ui_effect": {
                    "route": "/payments",
                    "filter": filter_params,
                    "highlight_id": payment_id,
                    "open_drawer": "export",
                },
            },
        ]
        summary = f"Filter {label_scope} payments and export a CSV operations report."

    else:
        filter_params = {}
        if payment_id:
            filter_params["search"] = payment_id
        if status_filter:
            filter_params["status"] = status_filter
        if max_amount is not None:
            filter_params["max_amount"] = max_amount
        if "duplicate" in q_lower and not filter_params:
            filter_params["search"] = "Duplicate"

        steps = [
            {
                "step_id": "s1",
                "action": "navigate_and_filter",
                "label": "Filter payments matching query",
                "params": filter_params,
                "depends_on": [],
                "requires_permission": None,
                "ui_effect": {
                    "route": "/payments",
                    "filter": filter_params,
                    "highlight_id": payment_id,
                    "open_drawer": None,
                },
            }
        ]
        summary = f"Filter payments ledger for: {query}"

    return {
        "intent_id": intent_id,
        "raw_query": query,
        "summary": summary,
        "steps": steps,
    }


def _validate_compiled_plan(plan: Any, query: str) -> Optional[Dict[str, Any]]:
    if not isinstance(plan, dict):
        return None
    steps = plan.get("steps")
    if not isinstance(steps, list) or not steps or len(steps) > 6:
        return None

    normalized_steps: List[Dict[str, Any]] = []
    for idx, step in enumerate(steps, start=1):
        if not isinstance(step, dict):
            return None
        action = step.get("action")
        if action not in SUPPORTED_ACTIONS:
            return None

        ui_effect = step.get("ui_effect") or {}
        if not isinstance(ui_effect, dict):
            ui_effect = {}

        req_perm = step.get("requires_permission")
        if req_perm not in (None, "payments:refund", "reports:export"):
            req_perm = None

        normalized_steps.append(
            {
                "step_id": step.get("step_id") or f"s{idx}",
                "action": action,
                "label": step.get("label") or action.replace("_", " ").title(),
                "params": step.get("params") if isinstance(step.get("params"), dict) else {},
                "depends_on": step.get("depends_on") if isinstance(step.get("depends_on"), list) else [],
                "requires_permission": req_perm,
                "ui_effect": {
                    "route": ui_effect.get("route", "/payments"),
                    "filter": ui_effect.get("filter") if isinstance(ui_effect.get("filter"), dict) else {},
                    "highlight_id": ui_effect.get("highlight_id"),
                    "open_drawer": ui_effect.get("open_drawer"),
                },
            }
        )

    intent_id = plan.get("intent_id")
    if not isinstance(intent_id, str) or not intent_id.startswith("int_"):
        intent_id = _new_intent_id()

    candidate = {
        "intent_id": intent_id,
        "raw_query": query,
        "summary": str(plan.get("summary") or f"Workflow plan for: {query}"),
        "steps": normalized_steps,
    }
    try:
        validated = WorkflowPlanSchema.model_validate(candidate)
        return validated.model_dump()
    except ValidationError:
        return None


def compile_intent(query: str) -> Dict[str, Any]:
    """
    Convert a natural-language FinTech ops query into a signed Workflow DAG.
    Enforces prompt-injection checks before invoking Gemini 2.5 Flash or the
    deterministic fallback compiler, and validates against WorkflowPlanSchema.
    """
    matched_rule = detect_prompt_injection(query)
    if matched_rule is not None:
        raise PromptInjectionError(
            f"Prompt injection pattern detected ({matched_rule})."
        )

    load_dotenv(_ENV_PATH, override=False)
    api_key = os.getenv("GEMINI_API_KEY", "").strip()

    compiled_plan: Optional[Dict[str, Any]] = None

    if api_key:
        try:
            from google import genai
            from google.genai import types

            client = genai.Client(api_key=api_key)
            prompt = f"""
You are the Intent Compiler for WebIntentOS, a FinTech Operations Console.
Convert the operator query into a JSON Workflow DAG (max 6 steps) using ONLY these supported actions:
- navigate_and_filter (requires_permission: null; params/ui_effect.filter keys: status ["FAILED"|"CAPTURED"|"REFUNDED"|"PENDING"], search, min_amount, max_amount)
- inspect_gateway_logs (requires_permission: null; params: {{ "payment_id": "PAY-..." }}; ui_effect.open_drawer: "logs:PAY-..." or null)
- check_refund_policy (requires_permission: null; params: {{ "payment_id": "PAY-...", "max_amount": number | null }})
- issue_refund (requires_permission: "payments:refund"; params: {{ "payment_id": "PAY-...", "reason": "..." }})
- export_report (requires_permission: "reports:export"; params: {{ "status": ..., "format": "csv" }})

Rules:
- ui_effect.route MUST be "/payments" or "/audit".
- status MUST be uppercase ("FAILED", "CAPTURED", "REFUNDED", or "PENDING").
- Use "min_amount" (for over/above/greater than) and "max_amount" (for under/below/less than), NEVER "amount_gt".
- If inspecting logs without a specific PAY-ID in the query, set open_drawer to null and keep route "/payments".

Return strict JSON matching this exact shape:
{{
  "intent_id": "int_<short_id>",
  "raw_query": "<original query>",
  "summary": "<one sentence summary>",
  "steps": [
    {{
      "step_id": "s1",
      "action": "navigate_and_filter",
      "label": "<human readable label>",
      "params": {{}},
      "depends_on": [],
      "requires_permission": null,
      "ui_effect": {{
        "route": "/payments",
        "filter": {{}},
        "highlight_id": null,
        "open_drawer": null
      }}
    }}
  ]
}}

Operator query: {query}
"""
            response = client.models.generate_content(
                model="gemini-2.5-flash",
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    temperature=0.0,
                ),
            )
            parsed = json.loads(response.text)
            validated = _validate_compiled_plan(parsed, query)
            if validated is not None:
                logger.info("Intent %s compiled via gemini-2.5-flash", validated["intent_id"])
                compiled_plan = validated
        except Exception as exc:
            logger.warning("Gemini compilation failed (%s); falling back to deterministic parser", exc)

    if compiled_plan is None:
        fallback = _fallback_compile(query)
        compiled_plan = WorkflowPlanSchema.model_validate(fallback).model_dump()

    compiled_plan["plan_signature"] = sign_plan(compiled_plan)
    return compiled_plan
