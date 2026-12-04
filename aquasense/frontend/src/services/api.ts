import { useAppStore } from '../store/useAppStore';

const API_BASE = import.meta.env.VITE_API_URL || '';

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const role = useAppStore.getState().userRole;
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      'x-operator-role': role,
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  const text = await res.text();
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = text;
  }
  if (!res.ok) {
    const errMsg =
      typeof parsed === 'object' && parsed && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return parsed as T;
}

export function subscribeEvents(onEvent: (type: string, data: unknown) => void): () => void {
  const es = new EventSource(`${API_BASE}/api/events/stream`);
  const handle = (type: string) => (ev: MessageEvent) => {
    try {
      onEvent(type, JSON.parse(ev.data));
    } catch {
      onEvent(type, ev.data);
    }
  };
  es.addEventListener('connected', handle('connected'));
  es.addEventListener('case_update', handle('case_update'));
  es.addEventListener('scenario_replayed', handle('scenario_replayed'));
  es.addEventListener('resilience_update', handle('resilience_update'));
  return () => es.close();
}
