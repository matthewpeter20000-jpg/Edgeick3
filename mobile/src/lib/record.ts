import type { Outcome } from "../types";

export interface Settled {
  probability: number;
  outcome: Outcome;
}

export interface TrackRecord {
  won: number;
  lost: number;
  push: number;
  /** Average probability the app gave these picks, and how often they really won */
  expected: number | null;
  actual: number | null;
}

/** Compares what the app claimed with what happened. Returned stakes count for neither side. */
export function trackRecord(picks: Settled[]): TrackRecord {
  const count = (o: Outcome) => picks.filter((p) => p.outcome === o).length;
  const decided = picks.filter((p) => p.outcome !== "push");
  return {
    won: count("won"),
    lost: count("lost"),
    push: count("push"),
    expected: decided.length ? decided.reduce((s, p) => s + p.probability, 0) / decided.length : null,
    actual: decided.length ? count("won") / decided.length : null,
  };
}
