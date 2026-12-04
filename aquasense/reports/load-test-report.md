# AQUASENSE Load Test Report (`autocannon`)

- **Target Endpoint**: `GET /api/priorities` (full prioritized queue, 4-role fusion snapshot, bilingual explanations)
- **Tool**: `autocannon`, 4-second sustained load per concurrency tier, CPU-only Node.js/Fastify server
- **Run Timestamp**: 2026-12-04T05:18:35.629Z

| Concurrent Users | Total Requests | Errors / Non-2xx | Throughput (req/s) | Avg Latency (ms) | p50 (ms) | p97.5 (ms) | p99 (ms) | Max (ms) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 5 | 12829 | 0 / 0 | 3208 | 1.08 | 1 | 1 | 2 | 59 |
| 10 | 13695 | 0 / 0 | 3424.5 | 2.25 | 2 | 3 | 3 | 12 |
| 25 | 13709 | 0 / 0 | 3427.5 | 6.82 | 7 | 7 | 8 | 51 |
| 50 | 12704 | 0 / 0 | 3176.5 | 15.09 | 14 | 17 | 55 | 195 |

## Observations
- Versioned state-cache invalidation ensures repeated priority reads execute with **0 errors** across 5, 10, 25, and 50 concurrent operators.
- All latencies above are measured directly from `autocannon` against the running Fastify server.
