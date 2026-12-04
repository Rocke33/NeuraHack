#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if [ ! -f "data/extended_baseline.csv" ]; then
  python3 scripts/generate_baseline.py
fi

if [ ! -f "models/ranker_weights.json" ]; then
  python3 scripts/train_and_validate.py
fi

echo "Starting NRW & Leak Prioritization Command Platform on http://127.0.0.1:${NRW_PORT:-8080}"
exec python3 -m backend.server
