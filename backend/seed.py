import json
from datetime import timedelta
from sqlalchemy.orm import Session

from models import AuditLog, GatewayLog, Payment, utc_now


def _build_seed_records():
    """Return initial 18 Payment specs and their associated GatewayLog entries."""
    now = utc_now()

    # Exact time offsets across the last 14 days (days, hours, minutes ago)
    specs = [
        {
            "id": "PAY-4821",
            "order_id": "ORD-9114",
            "customer_name": "Aarav Sharma",
            "amount": 3200.0,
            "status": "FAILED",
            "gateway_error_code": "UPI_PSP_TIMEOUT",
            "note": "Customer debited reported; pending PSP reconciliation",
            "offset": timedelta(hours=2, minutes=15),
            "logs": [
                (
                    timedelta(seconds=32),
                    "INFO",
                    "UPI collect request initiated via NPCI switch",
                    {
                        "event": "upi.collect.initiated",
                        "vpa": "aarav.sharma@okicici",
                        "psp": "ICICI_PSP",
                        "txn_ref": "NPCI-20261204-882101",
                        "amount_paise": 320000,
                    },
                ),
                (
                    timedelta(seconds=17),
                    "INFO",
                    "Dispatched collect intent to downstream PSP gateway; awaiting customer MPIN confirmation",
                    {
                        "event": "psp.gateway.dispatched",
                        "psp": "ICICI_PSP",
                        "hop_latency_ms": 412,
                        "callback_url": "https://api.webintent.internal/webhooks/upi",
                        "timeout_budget_ms": 30000,
                    },
                ),
                (
                    timedelta(seconds=0),
                    "ERROR",
                    "UPI PSP upstream read timeout after 30000ms; settlement state indeterminate",
                    {
                        "event": "upi.psp.timeout",
                        "error_code": "UPI_PSP_TIMEOUT",
                        "psp": "ICICI_PSP",
                        "http_status": 504,
                        "elapsed_ms": 30018,
                        "retryable": True,
                    },
                ),
            ],
        },
        {
            "id": "PAY-4825",
            "order_id": "ORD-9118",
            "customer_name": "Priya Nair",
            "amount": 14500.0,
            "status": "FAILED",
            "gateway_error_code": "ISSUER_BANK_DECLINED",
            "note": "High-value card transaction declined by issuer",
            "offset": timedelta(hours=5, minutes=40),
            "logs": [
                (
                    timedelta(seconds=18),
                    "INFO",
                    "Card tokenization and 3DS 2.2 challenge completed",
                    {
                        "event": "card.3ds.authenticated",
                        "network": "VISA",
                        "last4": "4912",
                        "issuer": "HDFC Bank",
                        "eci": "05",
                    },
                ),
                (
                    timedelta(seconds=6),
                    "INFO",
                    "Authorization request routed to HDFC issuer host",
                    {
                        "event": "card.auth.routed",
                        "acquirer": "AXIS_ACQ",
                        "rrn": "633918442910",
                        "amount_paise": 1450000,
                    },
                ),
                (
                    timedelta(seconds=0),
                    "ERROR",
                    "Issuer bank declined authorization (ISO8583 response code 05: Do Not Honor)",
                    {
                        "event": "card.auth.declined",
                        "error_code": "ISSUER_BANK_DECLINED",
                        "iso_response_code": "05",
                        "issuer": "HDFC Bank",
                        "risk_flag": "VELOCITY_LIMIT_EXCEEDED",
                    },
                ),
            ],
        },
        {
            "id": "PAY-4829",
            "order_id": "ORD-9122",
            "customer_name": "Rohan Mehta",
            "amount": 1850.0,
            "status": "CAPTURED",
            "gateway_error_code": None,
            "note": None,
            "offset": timedelta(hours=1, minutes=12, seconds=8),
            "logs": [
                (
                    timedelta(seconds=4),
                    "INFO",
                    "UPI AutoPay / QR intent authorized for ORD-9122",
                    {
                        "event": "upi.intent.authorized",
                        "vpa": "rohan.mehta@ybl",
                        "amount_paise": 185000,
                    },
                ),
                (
                    timedelta(seconds=0),
                    "INFO",
                    "Payment captured and settled to merchant nodal account",
                    {
                        "event": "payment.captured",
                        "utr": "UTR633900184412",
                        "settlement_batch": "BATCH-20261204-A",
                    },
                ),
            ],
        },
        {
            "id": "PAY-4830",
            "order_id": "ORD-9122",
            "customer_name": "Rohan Mehta",
            "amount": 1850.0,
            "status": "CAPTURED",
            "gateway_error_code": None,
            "note": "Duplicate charge candidate",
            "offset": timedelta(hours=1, minutes=12),
            "logs": [
                (
                    timedelta(seconds=5),
                    "INFO",
                    "Second payment attempt received for ORD-9122 without idempotency key",
                    {
                        "event": "payment.duplicate_warning",
                        "order_id": "ORD-9122",
                        "prior_payment_id": "PAY-4829",
                        "delta_seconds": 8,
                    },
                ),
                (
                    timedelta(seconds=0),
                    "INFO",
                    "Payment captured; flagged as duplicate charge candidate for ops review",
                    {
                        "event": "payment.captured",
                        "utr": "UTR633900184499",
                        "duplicate_candidate": True,
                        "matched_payment_id": "PAY-4829",
                    },
                ),
            ],
        },
        {
            "id": "PAY-4832",
            "order_id": "ORD-9125",
            "customer_name": "Ananya Iyer",
            "amount": 6490.0,
            "status": "CAPTURED",
            "gateway_error_code": None,
            "note": None,
            "offset": timedelta(minutes=35),
            "logs": [
                (
                    timedelta(seconds=3),
                    "INFO",
                    "Netbanking session authenticated with SBI Retail",
                    {"event": "nb.authenticated", "bank_code": "SBIN", "amount_paise": 649000},
                ),
                (
                    timedelta(seconds=0),
                    "INFO",
                    "Payment captured via SBI Netbanking",
                    {"event": "payment.captured", "bank_ref": "SBIN992817410"},
                ),
            ],
        },
        {
            "id": "PAY-4831",
            "order_id": "ORD-9123",
            "customer_name": "Vikramaditya Rao",
            "amount": 24999.0,
            "status": "CAPTURED",
            "gateway_error_code": None,
            "note": None,
            "offset": timedelta(hours=3, minutes=10),
            "logs": [
                (
                    timedelta(seconds=6),
                    "INFO",
                    "Corporate RuPay Credit authorization approved",
                    {"event": "card.auth.approved", "network": "RUPAY", "last4": "8831"},
                ),
                (
                    timedelta(seconds=0),
                    "INFO",
                    "Payment captured successfully",
                    {"event": "payment.captured", "rrn": "633915009123"},
                ),
            ],
        },
        {
            "id": "PAY-4828",
            "order_id": "ORD-9121",
            "customer_name": "Sneha Kulkarni",
            "amount": 920.0,
            "status": "REFUNDED",
            "gateway_error_code": None,
            "note": "Customer cancelled order prior to dispatch",
            "offset": timedelta(days=1, hours=2),
            "logs": [
                (
                    timedelta(hours=1),
                    "INFO",
                    "Payment captured via UPI intent",
                    {"event": "payment.captured", "vpa": "sneha.k@oksbi", "amount_paise": 92000},
                ),
                (
                    timedelta(seconds=0),
                    "INFO",
                    "Full refund processed to source VPA",
                    {"event": "refund.processed", "refund_id": "RFND-2201", "amount_paise": 92000},
                ),
            ],
        },
        {
            "id": "PAY-4827",
            "order_id": "ORD-9120",
            "customer_name": "Kabir Malhotra",
            "amount": 5400.0,
            "status": "FAILED",
            "gateway_error_code": "INSUFFICIENT_FUNDS",
            "note": None,
            "offset": timedelta(days=1, hours=7),
            "logs": [
                (
                    timedelta(seconds=9),
                    "INFO",
                    "UPI debit request sent to Kotak PSP",
                    {"event": "upi.debit.sent", "vpa": "kabir.m@kotak", "amount_paise": 540000},
                ),
                (
                    timedelta(seconds=0),
                    "ERROR",
                    "NPCI returned Z9: Insufficient funds in remitter account",
                    {"event": "upi.debit.failed", "error_code": "INSUFFICIENT_FUNDS", "npci_code": "Z9"},
                ),
            ],
        },
        {
            "id": "PAY-4826",
            "order_id": "ORD-9119",
            "customer_name": "Meera Krishnan",
            "amount": 4150.0,
            "status": "CAPTURED",
            "gateway_error_code": None,
            "note": None,
            "offset": timedelta(days=2, hours=4),
            "logs": [
                (
                    timedelta(seconds=4),
                    "INFO",
                    "Mastercard 3DS verification succeeded",
                    {"event": "card.3ds.authenticated", "network": "MASTERCARD", "last4": "3045"},
                ),
                (
                    timedelta(seconds=0),
                    "INFO",
                    "Payment captured",
                    {"event": "payment.captured", "rrn": "633711204912"},
                ),
            ],
        },
        {
            "id": "PAY-4824",
            "order_id": "ORD-9117",
            "customer_name": "Arjun Deshmukh",
            "amount": 11200.0,
            "status": "CAPTURED",
            "gateway_error_code": None,
            "note": None,
            "offset": timedelta(days=3, hours=1),
            "logs": [
                (
                    timedelta(seconds=5),
                    "INFO",
                    "ICICI Netbanking payment confirmed",
                    {"event": "nb.confirmed", "bank_code": "ICIC", "amount_paise": 1120000},
                ),
                (
                    timedelta(seconds=0),
                    "INFO",
                    "Payment captured and queued for T+1 settlement",
                    {"event": "payment.captured", "utr": "UTR633609112233"},
                ),
            ],
        },
        {
            "id": "PAY-4823",
            "order_id": "ORD-9116",
            "customer_name": "Divya Chatterjee",
            "amount": 2750.0,
            "status": "REFUNDED",
            "gateway_error_code": None,
            "note": "Item out of stock; auto-refund issued",
            "offset": timedelta(days=4, hours=6),
            "logs": [
                (
                    timedelta(hours=3),
                    "INFO",
                    "Payment captured via Visa Debit",
                    {"event": "payment.captured", "last4": "7721", "amount_paise": 275000},
                ),
                (
                    timedelta(seconds=0),
                    "INFO",
                    "Refund settled back to Visa card",
                    {"event": "refund.processed", "refund_id": "RFND-2188", "arn": "ARN8829104421"},
                ),
            ],
        },
        {
            "id": "PAY-4822",
            "order_id": "ORD-9115",
            "customer_name": "Siddharth Verma",
            "amount": 8900.0,
            "status": "CAPTURED",
            "gateway_error_code": None,
            "note": None,
            "offset": timedelta(days=5, hours=3),
            "logs": [
                (
                    timedelta(seconds=2),
                    "INFO",
                    "UPI intent completed on PhonePe PSP",
                    {"event": "upi.intent.completed", "vpa": "siddharth.v@ybl", "amount_paise": 890000},
                ),
                (
                    timedelta(seconds=0),
                    "INFO",
                    "Payment captured",
                    {"event": "payment.captured", "utr": "UTR633488109921"},
                ),
            ],
        },
        {
            "id": "PAY-4820",
            "order_id": "ORD-9113",
            "customer_name": "Neha Joshi",
            "amount": 7650.0,
            "status": "FAILED",
            "gateway_error_code": "RISK_FRAUD_BLOCK",
            "note": "Blocked by velocity fraud rule",
            "offset": timedelta(days=6, hours=9),
            "logs": [
                (
                    timedelta(seconds=4),
                    "INFO",
                    "Risk scoring invoked prior to card auth",
                    {"event": "risk.evaluated", "score": 91, "threshold": 75},
                ),
                (
                    timedelta(seconds=0),
                    "ERROR",
                    "Transaction blocked by fraud velocity rule VEL-14",
                    {"event": "risk.blocked", "error_code": "RISK_FRAUD_BLOCK", "rule": "VEL-14"},
                ),
            ],
        },
        {
            "id": "PAY-4819",
            "order_id": "ORD-9112",
            "customer_name": "Rajeshwar Singh",
            "amount": 19400.0,
            "status": "CAPTURED",
            "gateway_error_code": None,
            "note": None,
            "offset": timedelta(days=7, hours=5),
            "logs": [
                (
                    timedelta(seconds=5),
                    "INFO",
                    "Amex SafeKey authentication passed",
                    {"event": "card.3ds.authenticated", "network": "AMEX", "last4": "1008"},
                ),
                (
                    timedelta(seconds=0),
                    "INFO",
                    "Payment captured",
                    {"event": "payment.captured", "rrn": "633219001122"},
                ),
            ],
        },
        {
            "id": "PAY-4818",
            "order_id": "ORD-9111",
            "customer_name": "Pooja Agarwal",
            "amount": 1299.0,
            "status": "REFUNDED",
            "gateway_error_code": None,
            "note": "Merchant-initiated partial service refund",
            "offset": timedelta(days=9, hours=2),
            "logs": [
                (
                    timedelta(hours=12),
                    "INFO",
                    "Payment captured via Paytm Wallet",
                    {"event": "payment.captured", "wallet": "PAYTM", "amount_paise": 129900},
                ),
                (
                    timedelta(seconds=0),
                    "INFO",
                    "Refund credited to Paytm Wallet",
                    {"event": "refund.processed", "refund_id": "RFND-2154", "amount_paise": 129900},
                ),
            ],
        },
        {
            "id": "PAY-4817",
            "order_id": "ORD-9110",
            "customer_name": "Karthik Subramanian",
            "amount": 3890.0,
            "status": "FAILED",
            "gateway_error_code": "UPI_PSP_TIMEOUT",
            "note": None,
            "offset": timedelta(days=10, hours=8),
            "logs": [
                (
                    timedelta(seconds=30),
                    "INFO",
                    "UPI collect initiated on Axis PSP",
                    {"event": "upi.collect.initiated", "vpa": "karthik.s@okaxis", "amount_paise": 389000},
                ),
                (
                    timedelta(seconds=0),
                    "ERROR",
                    "Axis PSP gateway timed out before NPCI ack",
                    {"event": "upi.psp.timeout", "error_code": "UPI_PSP_TIMEOUT", "elapsed_ms": 30011},
                ),
            ],
        },
        {
            "id": "PAY-4816",
            "order_id": "ORD-9109",
            "customer_name": "Ishita Banerjee",
            "amount": 15800.0,
            "status": "CAPTURED",
            "gateway_error_code": None,
            "note": None,
            "offset": timedelta(days=12, hours=4),
            "logs": [
                (
                    timedelta(seconds=4),
                    "INFO",
                    "HDFC Netbanking auth completed",
                    {"event": "nb.authenticated", "bank_code": "HDFC", "amount_paise": 1580000},
                ),
                (
                    timedelta(seconds=0),
                    "INFO",
                    "Payment captured",
                    {"event": "payment.captured", "bank_ref": "HDFC88291033"},
                ),
            ],
        },
        {
            "id": "PAY-4815",
            "order_id": "ORD-9108",
            "customer_name": "Nikhil Kapoor",
            "amount": 495.0,
            "status": "CAPTURED",
            "gateway_error_code": None,
            "note": None,
            "offset": timedelta(days=13, hours=11),
            "logs": [
                (
                    timedelta(seconds=3),
                    "INFO",
                    "UPI intent confirmed via BHIM",
                    {"event": "upi.intent.confirmed", "vpa": "nikhil@upi", "amount_paise": 49500},
                ),
                (
                    timedelta(seconds=0),
                    "INFO",
                    "Payment captured",
                    {"event": "payment.captured", "utr": "UTR632601884210"},
                ),
            ],
        },
    ]

    payments = []
    logs = []
    for spec in specs:
        created_at = now - spec["offset"]
        payments.append(
            Payment(
                id=spec["id"],
                order_id=spec["order_id"],
                customer_name=spec["customer_name"],
                amount=spec["amount"],
                status=spec["status"],
                gateway_error_code=spec["gateway_error_code"],
                note=spec["note"],
                created_at=created_at,
            )
        )
        for log_delta, level, message, payload in spec["logs"]:
            logs.append(
                GatewayLog(
                    payment_id=spec["id"],
                    timestamp=created_at - log_delta,
                    level=level,
                    message=message,
                    raw_payload=json.dumps(payload),
                )
            )

    return payments, logs


def seed_database(db: Session, force: bool = False) -> int:
    """
    Populate initial payments and gateway logs.
    If force=False, runs idempotently only when the payments table is empty.
    If force=True, clears existing payments, gateway logs, and audit logs first.
    Returns the number of payments inserted.
    """
    if force:
        db.query(GatewayLog).delete()
        db.query(Payment).delete()
        db.query(AuditLog).delete()
        db.commit()
    elif db.query(Payment).first() is not None:
        return 0

    payments, logs = _build_seed_records()
    db.add_all(payments)
    db.flush()
    db.add_all(logs)
    db.commit()
    return len(payments)
