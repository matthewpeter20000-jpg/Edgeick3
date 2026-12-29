import type { MatchReport } from "../domain/types.js";
import { tierFor } from "./scoring.js";

export const byScore = (a: MatchReport, b: MatchReport): number =>
  (b.score?.total ?? 0) - (a.score?.total ?? 0) ||
  (b.pick?.probability ?? 0) - (a.pick?.probability ?? 0) ||
  (b.confidence?.score ?? 0) - (a.confidence?.score ?? 0);

export function setTier(r: MatchReport): void {
  if (!r.score || !r.pick || !r.confidence) return;
  r.tier = tierFor(r.score.total, r.pick.probability, r.confidence.level, r.devilsAdvocate?.verdict ?? null);
}

/**
 * The three best picks, best first. A match in the Avoid tier is never offered as a pick, so a
 * weak queue can return fewer than three.
 */
export function selectTop(reports: MatchReport[], allowSameMatch: boolean): MatchReport[] {
  const seen = new Set<string>();
  const top: MatchReport[] = [];
  for (const r of reports.filter((x) => x.status === "ranked" && x.tier !== 5).sort(byScore)) {
    const fixture = r.fixture!.key;
    // The same pick twice is one pick, whatever the setting says.
    const key = allowSameMatch ? `${fixture}|${r.pick!.code}` : fixture;
    if (seen.has(key)) continue;
    seen.add(key);
    top.push(r);
    if (top.length === 3) break;
  }
  return top;
}
