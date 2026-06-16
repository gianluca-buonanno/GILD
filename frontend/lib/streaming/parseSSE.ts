import type { Frame } from "./frames";

/** Parse an SSE response body (fetch + ReadableStream) into typed frames. */
export async function* parseSSE(res: Response): AsyncGenerator<Frame> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sep: number;
      while ((sep = buffer.indexOf("\n\n")) !== -1) {
        const rawEvent = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        for (const line of rawEvent.split("\n")) {
          const trimmed = line.replace(/^\s+/, "");
          if (!trimmed.startsWith("data:")) continue; // ": ..." heartbeats ignored
          const data = trimmed.slice(5).trim();
          if (!data) continue;
          try {
            yield JSON.parse(data) as Frame;
          } catch {
            /* ignore malformed frame */
          }
        }
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* noop */
    }
  }
}
