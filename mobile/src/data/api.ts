import type { MatchInput, Run, RunOptions } from "../types";
import type { Settings } from "./settings";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number | null,
  ) {
    super(message);
  }
}

type Server = Pick<Settings, "serverUrl" | "token">;

async function call<T>(server: Server, method: string, path: string, body?: unknown, timeoutMs = 20_000): Promise<T> {
  if (!server.serverUrl) throw new ApiError("Add your server address in Settings first.", "no_server", null);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  let res: Response;
  let text: string;
  try {
    res = await fetch(`${server.serverUrl}${path}`, {
      method,
      headers: {
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(server.token ? { authorization: `Bearer ${server.token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: abort.signal,
    });
    text = await res.text();
  } catch {
    throw new ApiError(
      abort.signal.aborted
        ? "The server took too long to answer. It may be waking up, so try again in a minute."
        : "Could not reach the server. Check your connection and the address in Settings.",
      "unreachable",
      null,
    );
  } finally {
    clearTimeout(timer);
  }
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new ApiError("That address answered, but it is not an EdgePick server.", "not_edgepick", res.status);
  }
  if (!res.ok) {
    const error = (data as { error?: { message?: string; code?: string } } | null)?.error;
    throw new ApiError(error?.message ?? `The server answered with an error (${res.status}).`, error?.code ?? "http", res.status);
  }
  return data as T;
}

export interface OcrRow {
  home: string;
  away: string;
  league: string | null;
  date: string | null;
  market: string | null;
  unclear: boolean;
}

export interface ServerStatus {
  ready: boolean;
  providers: { gemini: boolean; apiFootball: boolean; footballData: boolean; oddsApi: boolean };
}

export interface ServiceCheck {
  name: string;
  state: "ok" | "off" | "error";
  detail: string;
}

export const api = {
  status: (s: Server) => call<ServerStatus>(s, "GET", "/v1/status", undefined, 60_000),
  checks: (s: Server) => call<{ checks: ServiceCheck[] }>(s, "POST", "/v1/checks", {}, 120_000),
  readScreenshots: (s: Server, images: { mimeType: string; data: string }[]) =>
    call<{ rows: OcrRow[] }>(s, "POST", "/v1/ocr", { images }, 150_000),
  startRun: (s: Server, matches: MatchInput[], options: RunOptions) =>
    call<Run>(s, "POST", "/v1/runs", { matches, options }, 60_000),
  getRun: (s: Server, id: string) => call<Run>(s, "GET", `/v1/runs/${encodeURIComponent(id)}`),
  cancelRun: (s: Server, id: string) => call<null>(s, "DELETE", `/v1/runs/${encodeURIComponent(id)}`),
};
