/** An error whose message is safe and useful to show in the app. */
export class PublicError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export class UpstreamError extends Error {
  constructor(
    readonly provider: string,
    readonly status: number | null,
    message: string,
  ) {
    super(`${provider}: ${message}`);
  }
}

export const isAbort = (e: unknown): boolean =>
  e instanceof Error && (e.name === "AbortError" || e.message === "cancelled");

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
