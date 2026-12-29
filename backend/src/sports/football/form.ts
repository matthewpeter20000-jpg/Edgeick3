import type { ResultRow } from "../../providers/types.js";
import type { TeamEvidence } from "./evidence.js";

const goalsOf = (r: ResultRow, team: string) =>
  r.home === team ? { gf: r.homeGoals, ga: r.awayGoals } : { gf: r.awayGoals, ga: r.homeGoals };

const letter = (gf: number, ga: number) => (gf > ga ? "W" : gf < ga ? "L" : "D");
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const pct = (v: boolean[]) => Math.round((100 * v.filter(Boolean).length) / v.length);
const round = (n: number) => Math.round(n * 100) / 100;

const record = (rows: { gf: number; ga: number }[]) => {
  const l = rows.map((r) => letter(r.gf, r.ga));
  const n = (c: string) => l.filter((x) => x === c).length;
  return `W${n("W")} D${n("D")} L${n("L")}`;
};

/**
 * Fill form, venue splits and scoring rates from real results.
 * `results` are newest first and use the provider's own spelling of the team name.
 */
export function applyResults(
  t: TeamEvidence,
  team: string,
  venue: "home" | "away",
  results: ResultRow[],
  ranks: Record<string, number>,
  sourceId: string,
): void {
  const mine = results.filter((r) => r.home === team || r.away === team);
  if (!mine.length) return;
  const src = [sourceId];
  const all = mine.map((r) => ({ ...goalsOf(r, team), row: r }));
  const at = all.filter((r) => (venue === "home" ? r.row.home : r.row.away) === team);

  t.results = mine;
  t.resultsSource = sourceId;
  const last5 = all.slice(0, 5);
  t.topics.last5 = {
    value: `${last5.map((r) => letter(r.gf, r.ga)).join(" ")} (latest first)`,
    sourceIds: src,
  };
  if (all.length >= 6) {
    t.topics.last10 = {
      value: `${record(all)} in ${all.length}, goals ${all.reduce((s, r) => s + r.gf, 0)}-${all.reduce((s, r) => s + r.ga, 0)}`,
      sourceIds: src,
    };
  }
  if (at.length >= 2) {
    t.topics.venue_form = {
      value: `${record(at)} in last ${at.length} ${venue === "home" ? "at home" : "away"}`,
      sourceIds: src,
    };
  }

  // Averages over fewer than four games swing too much to use.
  if (all.length >= 4) {
    t.metrics.goals_for = { value: round(mean(all.map((r) => r.gf))), sourceIds: src };
    t.metrics.goals_against = { value: round(mean(all.map((r) => r.ga))), sourceIds: src };
    t.metrics.clean_sheet_pct = { value: pct(all.map((r) => r.ga === 0)), sourceIds: src };
    t.metrics.btts_pct = { value: pct(all.map((r) => r.gf > 0 && r.ga > 0)), sourceIds: src };
    t.metrics.over25_pct = { value: pct(all.map((r) => r.gf + r.ga > 2.5)), sourceIds: src };
    const diffs = all.map((r) => r.gf - r.ga);
    const m = mean(diffs);
    t.volatility = Math.sqrt(mean(diffs.map((d) => (d - m) ** 2)));
  }
  if (at.length >= 4) {
    t.metrics.venue_goals_for = { value: round(mean(at.map((r) => r.gf))), sourceIds: src };
    t.metrics.venue_goals_against = { value: round(mean(at.map((r) => r.ga))), sourceIds: src };
  }

  const ranked = all.flatMap((r) => {
    const rank = ranks[r.row.home === team ? r.row.away : r.row.home];
    return rank ? [{ ...r, rank }] : [];
  });
  const size = Object.keys(ranks).length;
  if (ranked.length >= 4 && size >= 6) {
    // Top of the table counts 1.3, bottom 0.7.
    const w = (rank: number) => 1.3 - (0.6 * (rank - 1)) / (size - 1);
    const got = ranked.reduce(
      (s, r) => s + w(r.rank) * (r.gf > r.ga ? 3 : r.gf === r.ga ? 1 : 0),
      0,
    );
    const max = ranked.reduce((s, r) => s + w(r.rank) * 3, 0);
    t.adjustedPoints = { value: Math.round((100 * got) / max), sourceIds: src };
    t.topics.opponent_strength = {
      value: `${t.adjustedPoints.value}% of points after weighting by opponent rank, average opponent ${ordinal(Math.round(mean(ranked.map((r) => r.rank))))} of ${size}`,
      sourceIds: src,
    };
  }
}

export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${s}`;
}
