import type { FastifyReply } from 'fastify';

export class MetricsService {
  private startTime = Date.now();
  private requestCounts = new Map<string, number>();
  private errorCounts = 0;
  private latenciesByRoute = new Map<string, number[]>();
  private sseClients = new Set<FastifyReply>();

  public observe(method: string, route: string, status: number, durationMs: number): void {
    const key = `${method} ${route} ${status}`;
    this.requestCounts.set(key, (this.requestCounts.get(key) ?? 0) + 1);
    if (status >= 500) this.errorCounts += 1;
    const arr = this.latenciesByRoute.get(route) ?? [];
    arr.push(durationMs);
    if (arr.length > 2000) arr.shift();
    this.latenciesByRoute.set(route, arr);
  }

  public addSseClient(reply: FastifyReply): void {
    this.sseClients.add(reply);
  }

  public removeSseClient(reply: FastifyReply): void {
    this.sseClients.delete(reply);
  }

  public broadcast(eventType: string, data: unknown): void {
    const payload = `event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.raw.write(payload);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }

  public summary() {
    const routeStats: Record<string, { count: number; avgMs: number; p50Ms: number; p95Ms: number; p99Ms: number }> = {};
    for (const [route, vals] of this.latenciesByRoute.entries()) {
      if (vals.length === 0) continue;
      const sorted = [...vals].sort((a, b) => a - b);
      const n = sorted.length;
      const sum = sorted.reduce((a, b) => a + b, 0);
      routeStats[route] = {
        count: n,
        avgMs: Math.round((sum / n) * 100) / 100,
        p50Ms: Math.round(sorted[Math.floor(0.5 * (n - 1))] * 100) / 100,
        p95Ms: Math.round(sorted[Math.floor(0.95 * (n - 1))] * 100) / 100,
        p99Ms: Math.round(sorted[Math.floor(0.99 * (n - 1))] * 100) / 100,
      };
    }
    const totalRequests = [...this.requestCounts.values()].reduce((a, b) => a + b, 0);
    return {
      uptimeSeconds: Math.round((Date.now() - this.startTime) / 100) / 10,
      totalRequests,
      errorCount: this.errorCounts,
      sseClients: this.sseClients.size,
      routeStats,
    };
  }

  public toPrometheus(): string {
    const lines = [
      '# HELP aquasense_uptime_seconds Backend uptime in seconds',
      '# TYPE aquasense_uptime_seconds gauge',
      `aquasense_uptime_seconds ${((Date.now() - this.startTime) / 1000).toFixed(2)}`,
      '# HELP aquasense_http_requests_total Total HTTP requests',
      '# TYPE aquasense_http_requests_total counter',
    ];
    for (const [key, count] of this.requestCounts.entries()) {
      const [method, route, status] = key.split(' ');
      lines.push(`aquasense_http_requests_total{method="${method}",route="${route}",status="${status}"} ${count}`);
    }
    lines.push('# HELP aquasense_http_errors_total Total 5xx HTTP errors');
    lines.push('# TYPE aquasense_http_errors_total counter');
    lines.push(`aquasense_http_errors_total ${this.errorCounts}`);
    return lines.join('\n') + '\n';
  }
}
