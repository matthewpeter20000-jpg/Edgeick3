import { UpstreamError, isAbort, messageOf } from "./errors.js";

export interface FetchJsonOptions {
  provider: string;
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: unknown;
  signal?: AbortSignal | undefined;
  timeoutMs: number;
  retries?: number;
  baseDelayMs: number;
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("cancelled", "AbortError"));
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("cancelled", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function retryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
}

/**
 * JSON over HTTP with a timeout and exponential backoff with jitter.
 * Retries network failures, 429 and 5xx. Other 4xx fail at once: repeating them cannot help.
 */
export async function fetchJson(
  url: string,
  o: FetchJsonOptions,
): Promise<{ data: unknown; headers: Headers }> {
  const retries = o.retries ?? 3;
  for (let attempt = 0; ; attempt++) {
    let failure: UpstreamError;
    let wait: number | null = null;
    try {
      const timeout = AbortSignal.timeout(o.timeoutMs);
      const res = await fetch(url, {
        method: o.method ?? "GET",
        headers: {
          accept: "application/json",
          ...(o.body === undefined ? {} : { "content-type": "application/json" }),
          ...o.headers,
        },
        body: o.body === undefined ? undefined : JSON.stringify(o.body),
        signal: o.signal ? AbortSignal.any([o.signal, timeout]) : timeout,
      });
      const text = await res.text();
      if (res.ok) {
        try {
          return { data: JSON.parse(text), headers: res.headers };
        } catch {
          failure = new UpstreamError(o.provider, res.status, "returned something that is not JSON");
        }
      } else {
        failure = new UpstreamError(o.provider, res.status, `HTTP ${res.status} ${describe(text)}`);
        if (!RETRYABLE.has(res.status)) throw failure;
        wait = retryAfterMs(res.headers.get("retry-after"));
      }
    } catch (e) {
      if (e instanceof UpstreamError) throw e;
      if (o.signal?.aborted) throw new DOMException("cancelled", "AbortError");
      const timedOut = isAbort(e) || (e instanceof Error && e.name === "TimeoutError");
      failure = new UpstreamError(o.provider, null, timedOut ? "timed out" : messageOf(e));
    }
    if (attempt >= retries) throw failure;
    const backoff = o.baseDelayMs * 2 ** attempt * (0.75 + Math.random() * 0.5);
    // A very long Retry-After means a spent quota. Waiting it out would hang the run.
    if (wait != null && wait > 60_000) throw failure;
    await sleep(Math.max(backoff, wait ?? 0), o.signal);
  }
}

/** Short, single-line reason taken from an error body. */
function describe(body: string): string {
  try {
    const j = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
    const m = typeof j.error === "string" ? j.error : (j.error?.message ?? j.message);
    if (m) return m.replace(/\s+/g, " ").slice(0, 300);
  } catch {
    /* not JSON */
  }
  return "";
}
