import type { ConfidenceLevel, Fixture } from "../../domain/types.js";
import type { FootballEvidence } from "./evidence.js";
import type { MarketView } from "./market.js";

export interface DataAudit {
  level: ConfidenceLevel;
  score: number;
  missing: string[];
  notes: string[];
}

/** Scores how much of the picture is actually backed by sources. 0-100. */
export function auditData(f: Fixture, e: FootballEvidence, market: MarketView | null, now: Date): DataAudit {
  const missing: string[] = [];
  const notes: string[] = [];
  let score = 0;
  const sides = [e.home, e.away] as const;
  const names = [f.home, f.away] as const;

  /** Half the points per team, with the gap named when it is absent. */
  const perTeam = (points: number, what: string, has: (t: (typeof sides)[number]) => boolean) =>
    sides.forEach((t, i) => {
      if (has(t)) score += points / 2;
      else missing.push(`${names[i]} ${what}`);
    });
  const once = (points: number, what: string, has: boolean) => {
    if (has) score += points;
    else missing.push(what);
  };

  once(8, "Kickoff time", f.kickoffTimeKnown && f.kickoffUtc !== null);
  perTeam(12, "recent form", (t) => Boolean(t.topics.last5 || t.topics.last10));
  perTeam(4, "home or away record", (t) => Boolean(t.topics.venue_form || t.metrics.venue_goals_for));
  perTeam(12, "scoring averages", (t) => Boolean(
    (t.metrics.goals_for ?? t.metrics.venue_goals_for) && (t.metrics.goals_against ?? t.metrics.venue_goals_against),
  ));
  perTeam(8, "xG", (t) => Boolean(t.metrics.xg_for && t.metrics.xg_against));
  once(6, "Head-to-head", e.meetings.length > 0 || Boolean(e.match.h2h));
  perTeam(20, "injury and suspension news", (t) => t.absencesChecked);
  perTeam(6, "lineup", (t) => t.lineup !== null);
  perTeam(8, "rest or motivation", (t) => Boolean(t.restDays || t.topics.rest || t.topics.motivation));
  once(12, "Betting odds", market !== null);

  const domains = new Set(
    e.sources.map((s) => (s.via === "web" ? s.title.toLowerCase() : s.via)),
  );
  score += Math.min(domains.size, 5) * 0.8;
  if (domains.size <= 2) {
    score -= 6;
    notes.push("Very few independent sources cover this match.");
  }
  if (e.conflicts.length) {
    score -= Math.min(15, e.conflicts.length * 5);
    notes.push(...e.conflicts.map((c) => `Sources disagree: ${c}`));
  }
  if (f.kickoffUtc) {
    const hours = (Date.parse(f.kickoffUtc) - now.getTime()) / 3_600_000;
    if (hours > 72) notes.push("Kickoff is more than three days away, so team news can still change.");
  }
  if (e.rejectedClaims > 0) {
    notes.push(
      `${e.rejectedClaims} extracted ${e.rejectedClaims === 1 ? "claim was" : "claims were"} dropped because no cited page supports ${e.rejectedClaims === 1 ? "it" : "them"}.`,
    );
  }
  for (const g of e.gaps.slice(0, 4)) notes.push(`Unavailable: ${g}`);

  const total = Math.round(Math.max(0, Math.min(100, score)));
  return { level: total >= 70 ? "High" : total >= 45 ? "Medium" : "Low", score: total, missing, notes };
}
