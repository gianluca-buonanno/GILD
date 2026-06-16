// In dev, the browser hits FastAPI directly (clean SSE, no Next proxy buffering hop).
// In run mode, FastAPI serves the static export, so requests are same-origin.
export const API_BASE =
  process.env.NODE_ENV === "development" ? "http://127.0.0.1:8000" : "";

export async function getJSON<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} — ${path}`);
  return (await res.json()) as T;
}

export async function postJSON<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} — ${path}`);
  return (await res.json()) as T;
}
