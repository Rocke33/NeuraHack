# Load Test Method & Measured Results

## 1. Method
- **Tool**: `scripts/load_test.py` (standard-library `ThreadPoolExecutor` + `urllib.request` client against `HighConcurrencyHTTPServer`, `request_queue_size = 128`).
- **Workload Mix**: `80%` `GET /api/v1/priorities` (full queue + fusion + bilingual explanations) and `20%` `POST /api/v1/ingest/metrics` (schema validation + state invalidation + re-ranking).
- **Command**:
  ```bash
  python3 scripts/load_test.py --concurrency 20 --requests 400
  ```

## 2. Measured Results (CPU-only, macOS local run)

| Metric | Measured Value |
|---|---|
| Concurrency | 20 workers |
| Total requests | 400 (320 reads, 80 metric ingest writes) |
| Wall time | 2.161 s |
| Throughput | **185.07 req/s** |
| HTTP / Socket Errors | **0 (0.00%)** |
| Min latency | 39.22 ms |
| p50 latency | **106.83 ms** |
| p95 latency | **130.08 ms** |
| p99 latency | **132.05 ms** |
| Max latency | 146.74 ms |
| Mean latency | 106.04 ms |

## 3. Bottleneck Identified & Fixed During Testing
During initial load testing with Python's default `ThreadingHTTPServer` (`request_queue_size = 5`) and uncached per-request Isolation Forest recomputation inside an `RLock`, 20 concurrent workers saturated the 5-slot listen backlog (`69%` connection errors, `p95 = 556 ms`). Increasing `request_queue_size` to `128` and adding state-versioned snapshot caching (`state_version == cached_priority_version`) eliminated all connection drops (`0.00%` error rate) and cut `p95` latency by `4.3x` down to `130.08 ms`.
