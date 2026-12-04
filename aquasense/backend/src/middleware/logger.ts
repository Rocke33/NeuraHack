const PHONE_RE = /(?:\+?880|0)1[3-9]\d{8}/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const SECRET_RE = /\b(?:password|token|secret|nid|account_no)[:=\s]*[^\s,;]+/gi;

export function redactPII(input: unknown): unknown {
  if (typeof input === 'string') {
    return input
      .replace(PHONE_RE, '[REDACTED_PHONE]')
      .replace(EMAIL_RE, '[REDACTED_EMAIL]')
      .replace(SECRET_RE, '[REDACTED_SECRET]');
  }
  if (Array.isArray(input)) {
    return input.map(redactPII);
  }
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      out[k] = redactPII(v);
    }
    return out;
  }
  return input;
}

export interface LogRecord {
  ts: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  eventType: string;
  message: string;
  details?: Record<string, unknown>;
}

const recentLogs: LogRecord[] = [];

export function logEvent(
  level: 'INFO' | 'WARN' | 'ERROR',
  eventType: string,
  message: string,
  details?: Record<string, unknown>
): LogRecord {
  const safeDetails = details ? (redactPII(details) as Record<string, unknown>) : undefined;
  const entry: LogRecord = {
    ts: new Date().toISOString(),
    level,
    eventType,
    message: redactPII(message) as string,
    ...(safeDetails ? { details: safeDetails } : {}),
  };
  recentLogs.unshift(entry);
  if (recentLogs.length > 300) recentLogs.length = 300;
  if (process.env.NODE_ENV !== 'test') {
    process.stdout.write(JSON.stringify(entry) + '\n');
  }
  return entry;
}

export function getRecentLogs(limit = 100): LogRecord[] {
  return recentLogs.slice(0, limit);
}
