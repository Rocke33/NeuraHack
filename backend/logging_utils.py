"""Structured JSON logging with automatic PII redaction."""

from __future__ import annotations

import json
import logging
import re
import sys
from datetime import datetime, timezone
from typing import Any

# Patterns for PII redaction in logs (Bangladesh phone numbers, emails, NID/account IDs).
_PHONE_RE = re.compile(r"(?:\+?880|0)1[3-9]\d{8}")
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_ACCT_RE = re.compile(r"\b(?:acct|account|nid|meter_no)[:=\s]*[A-Za-z0-9-]{6,}\b", re.IGNORECASE)


def redact_pii(value: Any) -> Any:
    """Recursively redact potential PII tokens from strings, dicts, and lists."""
    if isinstance(value, str):
        s = _PHONE_RE.sub("[REDACTED_PHONE]", value)
        s = _EMAIL_RE.sub("[REDACTED_EMAIL]", s)
        s = _ACCT_RE.sub("[REDACTED_ID]", s)
        return s
    if isinstance(value, dict):
        return {k: redact_pii(v) for k, v in value.items()}
    if isinstance(value, list):
        return [redact_pii(v) for v in value]
    return value


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "ts": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
            "level": record.levelname,
            "logger": record.name,
            "msg": redact_pii(record.getMessage()),
        }
        extra = getattr(record, "structured", None)
        if isinstance(extra, dict):
            payload.update(redact_pii(extra))
        return json.dumps(payload, ensure_ascii=False)


def get_logger(name: str = "nrw_platform") -> logging.Logger:
    logger = logging.getLogger(name)
    if not logger.handlers:
        handler = logging.StreamHandler(sys.stdout)
        handler.setFormatter(JsonFormatter())
        logger.addHandler(handler)
        logger.setLevel(logging.INFO)
        logger.propagate = False
    return logger


def log_event(logger: logging.Logger, event_type: str, **fields: Any) -> None:
    logger.info(event_type, extra={"structured": {"event_type": event_type, **fields}})
