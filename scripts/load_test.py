#!/usr/bin/env python3
"""Concurrent load test for the NRW Command Platform API.

Starts an isolated in-process server on an ephemeral localhost port (or targets
--url if provided), runs concurrent GET /api/v1/priorities and POST
/api/v1/ingest/metrics requests, and outputs latency percentiles, throughput,
and error rate.
"""

from __future__ import annotations

import argparse
import json
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.server import AppContext, HighConcurrencyHTTPServer, make_handler


def run_benchmark(base_url: str, concurrency: int, total_requests: int) -> dict:
    latencies_ms: list[float] = []
    errors = 0
    lock = threading.Lock()

    def one_request(idx: int) -> None:
        nonlocal errors
        t0 = time.perf_counter()
        try:
            if idx % 5 == 0:
                payload = json.dumps(
                    {
                        "records": [
                            {
                                "dma_id": "DMA-UTT-011",
                                "ts": "2025-12-01T00:00:00Z",
                                "metered_consumption_kl": 398.0,
                                "night_flow_kl_h": 11.2,
                                "inflow_kl": 405.0,
                                "data_quality_flags": "ok",
                            }
                        ]
                    }
                ).encode("utf-8")
                req = urllib.request.Request(
                    f"{base_url}/api/v1/ingest/metrics",
                    data=payload,
                    method="POST",
                    headers={"Content-Type": "application/json"},
                )
            else:
                req = urllib.request.Request(f"{base_url}/api/v1/priorities", method="GET")
            with urllib.request.urlopen(req, timeout=10) as resp:
                resp.read()
                if resp.status >= 400:
                    with lock:
                        errors += 1
        except Exception:
            with lock:
                errors += 1
        finally:
            dt_ms = (time.perf_counter() - t0) * 1000.0
            with lock:
                latencies_ms.append(dt_ms)

    t_start = time.perf_counter()
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        list(pool.map(one_request, range(total_requests)))
    wall_s = time.perf_counter() - t_start

    latencies_ms.sort()
    n = len(latencies_ms)
    return {
        "concurrency": concurrency,
        "total_requests": total_requests,
        "mix": "80% GET /api/v1/priorities + 20% POST /api/v1/ingest/metrics",
        "wall_time_s": round(wall_s, 3),
        "rps": round(total_requests / max(1e-6, wall_s), 2),
        "errors": errors,
        "error_rate_pct": round((errors / max(1, total_requests)) * 100.0, 2),
        "latency_ms": {
            "min": round(latencies_ms[0], 2),
            "p50": round(latencies_ms[int(0.50 * (n - 1))], 2),
            "p95": round(latencies_ms[int(0.95 * (n - 1))], 2),
            "p99": round(latencies_ms[int(0.99 * (n - 1))], 2),
            "max": round(latencies_ms[-1], 2),
            "mean": round(sum(latencies_ms) / n, 2),
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default=None, help="Existing server base URL")
    parser.add_argument("--concurrency", type=int, default=20)
    parser.add_argument("--requests", type=int, default=400)
    args = parser.parse_args()

    server = None
    base_url = args.url
    if not base_url:
        ctx = AppContext(db_path=None)
        server = HighConcurrencyHTTPServer(("127.0.0.1", 0), make_handler(ctx))
        port = server.server_port
        t = threading.Thread(target=server.serve_forever, daemon=True)
        t.start()
        base_url = f"http://127.0.0.1:{port}"

    try:
        res = run_benchmark(base_url, args.concurrency, args.requests)
        print(json.dumps(res, indent=2))
    finally:
        if server:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    main()
