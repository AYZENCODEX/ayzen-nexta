// Small fetch helper shared by api/seasons.ts and api/notifications.ts (cookie auth, JSON, 204-safe, throws Error(message) from { error: { message } }).
export async function send<T>(path: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method, credentials: 'include',
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error?.message ?? res.statusText);
  return data as T;
}
