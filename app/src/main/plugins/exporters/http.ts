/**
 * Shared HTTP helper for remote exporters: JSON in/out, honours 429
 * Retry-After, retries 5xx with backoff, and never retries a 4xx it can't fix.
 */
export class ExportHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body: string
  ) {
    super(message);
    this.name = "ExportHttpError";
  }
}

export interface JsonRequest {
  method?: "GET" | "POST" | "PUT" | "PATCH";
  headers?: Record<string, string>;
  body?: unknown;
  /** Raw body (already serialised); wins over `body`. */
  rawBody?: string;
  signal?: AbortSignal;
  fetch?: typeof fetch;
  retries?: number;
  /** Override sleeps in tests. */
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function requestJson<T = unknown>(url: string, r: JsonRequest = {}): Promise<T> {
  const doFetch = r.fetch ?? fetch;
  const sleep = r.sleep ?? defaultSleep;
  const retries = r.retries ?? 4;
  const body = r.rawBody ?? (r.body !== undefined ? JSON.stringify(r.body) : undefined);
  for (let attempt = 0; ; attempt++) {
    if (r.signal?.aborted) throw new Error("Export cancelled");
    let res: Response;
    try {
      res = await doFetch(url, {
        method: r.method ?? (body !== undefined ? "POST" : "GET"),
        headers: {
          Accept: "application/json",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...r.headers,
        },
        body,
        signal: r.signal,
      });
    } catch (err) {
      if (attempt >= retries || r.signal?.aborted) throw err;
      await sleep(Math.min(1000 * 2 ** attempt, 15_000));
      continue;
    }
    const text = await res.text();
    if (res.ok) return (text ? JSON.parse(text) : {}) as T;
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= retries) {
      throw new ExportHttpError(
        `${res.status} ${res.statusText || ""} from ${new URL(url).host}: ${text.slice(0, 300)}`.trim(),
        res.status,
        text
      );
    }
    const ra = Number(res.headers.get("retry-after"));
    await sleep(
      Number.isFinite(ra) && ra > 0
        ? Math.min(ra * 1000, 60_000)
        : Math.min(1000 * 2 ** attempt, 15_000)
    );
  }
}
