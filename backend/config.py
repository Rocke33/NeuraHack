"""Configuration and runtime resilience state for the NRW Command Platform."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
SAMPLES_DIR = Path(os.environ.get("NRW_SAMPLES_DIR", ROOT_DIR / "samples"))
SCENARIOS_DIR = Path(os.environ.get("NRW_SCENARIOS_DIR", ROOT_DIR / "scenarios"))
SCHEMAS_DIR = Path(os.environ.get("NRW_SCHEMAS_DIR", ROOT_DIR / "schemas"))
DATA_DIR = Path(os.environ.get("NRW_DATA_DIR", ROOT_DIR / "data"))
MODELS_DIR = Path(os.environ.get("NRW_MODELS_DIR", ROOT_DIR / "models"))
FRONTEND_DIR = Path(os.environ.get("NRW_FRONTEND_DIR", ROOT_DIR / "frontend"))

DB_PATH = Path(os.environ.get("NRW_DB_PATH", DATA_DIR / "platform.db"))
EXTENDED_BASELINE_PATH = DATA_DIR / "extended_baseline.csv"
RANKER_WEIGHTS_PATH = MODELS_DIR / "ranker_weights.json"

DEFAULT_HOST = os.environ.get("NRW_HOST", "0.0.0.0")
DEFAULT_PORT = int(os.environ.get("NRW_PORT", "8080"))

# Reference clock matching Data_Pack evening operational snapshot (2025-12-01 18:00Z = 00:00+06).
DEFAULT_EVAL_TS = os.environ.get("NRW_DEFAULT_EVAL_TS", "2025-12-01T18:00:00Z")

MODEL_VERSION = "nrw-fusion-v1.2.0"
POLICY_VERSION = "policy-2026.12"


@dataclass
class ResilienceFlags:
    """Runtime fault-injection toggles for resilience demos."""

    model_service_down: bool = False
    db_fault_readonly: bool = False
    disabled_roles: set[str] = field(default_factory=set)

    def to_dict(self) -> dict:
        return {
            "model_service_down": self.model_service_down,
            "db_fault_readonly": self.db_fault_readonly,
            "disabled_roles": sorted(self.disabled_roles),
        }
