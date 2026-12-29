import type { ConfidenceLevel, DevilsAdvocate, Penalty, Score, Tier } from "../domain/types.js";

export const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** Weights of the Safety & Edge Score. They sum to 1. */
export const WEIGHTS = {
  probability: 0.42,
  stability: 0.18,
  clarity: 0.16,
  data: 0.16,
  market: 0.08,
} as const;

const LOW_CONFIDENCE_PENALTY = 8;

export interface ScoreInput {
  probability: number;
  stability: { value: number; note: string };
  clarity: { value: number; note: string };
  data: { value: number; level: ConfidenceLevel; missing: number };
  market: { value: number; note: string };
}

export function composeScore(i: ScoreInput): Score {
  const parts: Score["parts"] = [
    {
      id: "probability",
      label: "Win probability",
      value: Math.round(i.probability * 100),
      weight: WEIGHTS.probability,
      note: "Model estimate",
    },
    { id: "stability", label: "Stability", value: Math.round(i.stability.value), weight: WEIGHTS.stability, note: i.stability.note },
    { id: "clarity", label: "Squad and motivation", value: Math.round(i.clarity.value), weight: WEIGHTS.clarity, note: i.clarity.note },
    {
      id: "data",
      label: "Data confidence",
      value: Math.round(i.data.value),
      weight: WEIGHTS.data,
      note: i.data.missing ? `${i.data.level}, ${i.data.missing} ${i.data.missing === 1 ? "item" : "items"} not verified` : i.data.level,
    },
    { id: "market", label: "Market check", value: Math.round(i.market.value), weight: WEIGHTS.market, note: i.market.note },
  ];
  const penalties: Penalty[] = [];
  if (i.data.level === "Low") penalties.push({ label: "Thin data", points: LOW_CONFIDENCE_PENALTY });
  return total({ total: 0, parts, penalties });
}

function total(s: Score): Score {
  const raw =
    s.parts.reduce((sum, p) => sum + p.value * p.weight, 0) - s.penalties.reduce((sum, p) => sum + p.points, 0);
  return { ...s, total: Math.round(clamp(raw, 0, 100) * 10) / 10 };
}

/** Points lost to the devil's advocate: none up to fragility 30, then rising to 21. */
export function advocatePoints(fragility: number, verdict: DevilsAdvocate["verdict"]): number {
  const base = Math.max(0, fragility - 30) * 0.3;
  const floor = verdict === "avoid" ? 12 : verdict === "downgrade" ? 4 : 0;
  return Math.round(Math.max(base, floor) * 10) / 10;
}

export function applyAdvocate(s: Score, d: DevilsAdvocate): Score {
  if (!d.pointsDeducted) return s;
  return total({ ...s, penalties: [...s.penalties, { label: "Devil's advocate", points: d.pointsDeducted }] });
}

/** Tier from the final score, with ceilings that a high score cannot buy its way past. */
export function tierFor(
  score: number,
  probability: number,
  level: ConfidenceLevel,
  verdict: DevilsAdvocate["verdict"] | null,
): Tier {
  let tier: Tier = score >= 74 ? 1 : score >= 66 ? 2 : score >= 56 ? 3 : score >= 44 ? 4 : 5;
  const atBest = (t: Tier) => {
    if (tier < t) tier = t;
  };
  if (probability < 0.68) atBest(2);
  if (probability < 0.55) atBest(3);
  if (probability < 0.45) atBest(4);
  if (probability < 0.33) atBest(5);
  if (level === "Low") atBest(3);
  if (verdict === "avoid") atBest(4);
  return tier;
}
