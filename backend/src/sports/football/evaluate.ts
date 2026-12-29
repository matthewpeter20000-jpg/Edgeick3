import { z } from "zod";
import {
  AUTO_CANDIDATES,
  backedSide,
  goalNeed,
  marketCode,
  marketLabel,
  type PricedMarket,
} from "../../domain/markets.js";
import type { Fixture, Pick, Reason, RunOptions } from "../../domain/types.js";
import { messageOf } from "../../lib/errors.js";
import { numbersIn } from "../../lib/grounding.js";
import { fitLambdas, outcome, price, scoreGrid, type Grid, type Lambdas } from "../../model/goals.js";
import type { OddsSnapshot } from "../../model/oddsHistory.js";
import { composeScore, clamp } from "../../pipeline/scoring.js";
import type { Evaluation, SportContext } from "../types.js";
import { auditData } from "./confidence.js";
import type { FootballEvidence, TeamEvidence } from "./evidence.js";
import { probabilityFor, readMarket, type MarketView } from "./market.js";
import { digestOf, present } from "./present.js";
import { ANALYST_SYSTEM } from "./prompts.js";

/** Long-run average goals per team in top-flight football, used as the neutral starting point. */
const BASE: Lambdas = { home: 1.45, away: 1.18 };

const Analyst = z.object({
  homeGoals: z.number().min(0.1).max(5),
  awayGoals: z.number().min(0.1).max(5),
  reasons: z.array(z.object({ text: z.string(), sourceIds: z.array(z.string()) })).max(6),
  risks: z.array(z.string()).max(5),
});
type Analyst = z.infer<typeof Analyst>;

/** Goal expectations from verified averages: each attack against the opposing defence. */
export function lambdasFromStats(home: TeamEvidence, away: TeamEvidence): Lambdas | null {
  const rate = (t: TeamEvidence, venue: "home" | "away", what: "for" | "against"): number | null => {
    const m = t.metrics;
    const league = what === "for" ? BASE[venue] : BASE[venue === "home" ? "away" : "home"];
    const venueGoals = m[`venue_goals_${what}`]?.value;
    const allGoals = m[`goals_${what}`]?.value;
    const xg = m[`xg_${what}`]?.value;
    // Season-wide averages mix home and away games, so shift them to this venue.
    const mid = (BASE.home + BASE.away) / 2;
    const goals = venueGoals ?? (allGoals != null ? (allGoals * league) / mid : null);
    const expected = xg != null ? (xg * league) / mid : null;
    if (goals == null && expected == null) return null;
    // xG predicts future goals better than past goals do, so it leads when present.
    const raw = goals == null ? expected! : expected == null ? goals : 0.6 * expected + 0.4 * goals;
    // Pull toward the average, since ten games are a small sample.
    return (0.65 * raw + 0.35 * league) / league;
  };
  const hf = rate(home, "home", "for");
  const ha = rate(home, "home", "against");
  const af = rate(away, "away", "for");
  const aa = rate(away, "away", "against");
  if (hf == null || ha == null || af == null || aa == null) return null;
  return {
    home: clamp(BASE.home * hf * aa, 0.2, 4),
    away: clamp(BASE.away * af * ha, 0.2, 4),
  };
}

function lambdasFromMarket(m: MarketView | null): Lambdas | null {
  const p = m?.consensus;
  if (!p?.W1 || !p.X || !p.W2) return null;
  return fitLambdas({ home: p.W1, draw: p.X, away: p.W2, over25: p["O2.5"] ?? null });
}

interface Estimate {
  name: string;
  weight: number;
  l: Lambdas;
}

/**
 * Blend the three views. Closing-type market prices are the best single forecaster in football,
 * so they carry half the weight when present. These weights are judgement, not fitted values.
 */
export function blend(
  market: Lambdas | null,
  stats: Lambdas | null,
  analyst: Lambdas | null,
): { l: Lambdas; parts: Estimate[] } | null {
  const parts: Estimate[] = [];
  if (market) parts.push({ name: "bookmaker prices", weight: 0.5, l: market });
  if (stats) parts.push({ name: "scoring averages", weight: 0.2, l: stats });
  if (analyst) parts.push({ name: "research analyst", weight: 0.3, l: analyst });
  if (!parts.length) return null;
  const total = parts.reduce((s, p) => s + p.weight, 0);
  let home = parts.reduce((s, p) => s + p.weight * p.l.home, 0) / total;
  let away = parts.reduce((s, p) => s + p.weight * p.l.away, 0) / total;
  if (parts.length === 1 && !market) {
    // One unconfirmed opinion: move it 30% of the way back to an average match.
    home = 0.7 * home + 0.3 * BASE.home;
    away = 0.7 * away + 0.3 * BASE.away;
  }
  return { l: { home, away }, parts };
}

const MAX_P = 0.97;

function toPick(
  grid: Grid,
  m: PricedMarket,
  market: MarketView | null,
  f: Fixture,
  autoSuggested: boolean,
): Pick {
  const { win, push } = price(grid, m);
  const probability = Math.min(win, MAX_P);
  const code = marketCode(m);
  const bookOdds = market?.prices[code] ?? null;
  return {
    market: m,
    code,
    label: marketLabel(m, f.home, f.away),
    autoSuggested,
    probability,
    pushProbability: push,
    fairOdds: Math.round((100 * (1 - push)) / Math.max(probability, 0.01)) / 100,
    bookOdds,
    marketProbability: market ? probabilityFor(market.consensus, m) : null,
    edge: bookOdds ? Math.round(1000 * (probability * bookOdds + push - 1)) / 1000 : null,
  };
}

/** Most probable market that still pays something, less a deduction when the views disagree. */
export function suggestMarket(grid: Grid, parts: Estimate[], minFairOdds: number): PricedMarket {
  const scored = AUTO_CANDIDATES.map((m) => {
    const p = price(grid, m).win;
    return { m, p, value: p - 0.5 * spreadOf(parts, m) };
  });
  const paying = scored.filter((s) => 1 / s.p >= minFairOdds);
  const pool = paying.length ? paying : scored;
  return pool.reduce((a, b) => (b.value > a.value ? b : a)).m;
}

function spreadOf(parts: Estimate[], m: PricedMarket): number {
  const p = parts.map((x) => price(scoreGrid(x.l), m).win);
  return Math.max(...p) - Math.min(...p);
}

/** Lineup, rotation and motivation doubts, counted only where they can hurt this pick. */
function squadClarity(e: FootballEvidence, m: PricedMarket): { value: number; notes: string[] } {
  const side = backedSide(m);
  const need = goalNeed(m);
  const notes: string[] = [];
  let value = 100;
  for (const s of ["home", "away"] as const) {
    const t = e[s];
    const weight = side === "both" ? 0.6 : side === s ? 1 : 0.35;
    const cut = (points: number, note?: string) => {
      value -= points * weight;
      if (note && weight >= 0.6) notes.push(note);
    };
    if (!t.absencesChecked) cut(22, "injury news missing");
    for (const a of t.absences) {
      if (!a.highImpact) continue;
      // A missing striker helps an under, a missing goalkeeper helps an over.
      const hurts =
        need === "goals" ? a.role !== "goalkeeper" : need === "few_goals" ? a.role === "goalkeeper" : side === "both" || side === s;
      if (hurts) cut(a.status === "doubtful" ? 7 : 13, `${a.player} ${a.status === "doubtful" ? "doubtful" : "missing"}`);
    }
    const r = t.rotationRisk?.value;
    if (r === "high") cut(20, "high rotation risk");
    else if (r === "medium") cut(9, "some rotation risk");
    else if (!r) cut(5);
    if (t.restDays && t.restDays.value <= 3) cut(9, `only ${t.restDays.value} days of rest`);
    if (!t.topics.motivation) cut(4);
    if (t.topics.manager) cut(4, "recent manager change");
    if (!t.lineup) cut(4);
    else if (t.lineup.confirmed) value += 3 * weight;
  }
  if (e.isDerby) {
    value -= 6;
    notes.push("derby");
  }
  return { value: clamp(value, 0, 100), notes };
}

function stability(e: FootballEvidence, m: PricedMarket, parts: Estimate[]): { value: number; note: string } {
  const spread = spreadOf(parts, m);
  let value = 100 - 260 * spread;
  const side = backedSide(m);
  const v = (side === "both" ? [e.home, e.away] : [e[side]])
    .map((t) => t.volatility)
    .filter((x): x is number => x !== null);
  const vol = v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  if (vol != null) value -= clamp((vol - 1.3) * 25, 0, 25);
  else value -= 8;
  if (parts.length === 1) value -= 25;
  return {
    value: clamp(value, 0, 100),
    note:
      parts.length === 1
        ? "Only one estimate available, nothing to compare it with"
        : `Estimates differ by ${Math.round(spread * 100)} points${vol != null ? (vol > 1.9 ? ", recent results swing widely" : ", recent results are steady") : ""}`,
  };
}

function marketCheck(
  e: FootballEvidence,
  m: PricedMarket,
  view: MarketView | null,
  earlier: OddsSnapshot | null,
  independent: number | null,
): { value: number; note: string; warnings: string[] } {
  if (!view) return { value: 50, note: "No odds found to check against", warnings: [] };
  const warnings: string[] = [];
  const code = marketCode(m);
  let value = 100;
  const pts = (x: number) => Math.round(Math.abs(x) * 100);

  const sharp = view.sharp[code];
  const soft = view.soft[code];
  if (sharp != null && soft != null && soft - sharp > 0.03) {
    value -= 25;
    warnings.push(`Sharp books rate this pick ${pts(soft - sharp)} points lower than other books.`);
  }
  const now = view.consensus[code];
  const before =
    earlier?.probabilities[code] ??
    // A single opening price still holds the margin, so compare it price to price.
    null;
  let drift = now != null && before != null ? before - now : null;
  const opening = e.openingOdds[code]?.value;
  const current = view.prices[code];
  if (drift == null && opening && current) drift = 1 / opening - 1 / current;
  if (drift != null && drift >= 0.04) {
    value -= drift >= 0.08 ? 45 : 25;
    warnings.push(
      `The price has drifted against this pick by ${pts(drift)} points. That can mean a lineup leak or a trap.`,
    );
  }
  // A heavy favourite losing support matters even when the pick is a goals market.
  for (const [c, name] of [["W1", "home"], ["W2", "away"]] as const) {
    const a = earlier?.probabilities[c];
    const b = view.consensus[c];
    if (c !== code && a != null && b != null && a > 0.6 && a - b >= 0.05) {
      value -= 15;
      warnings.push(`The ${name} favourite has drifted ${pts(a - b)} points. Check for late team news.`);
    }
  }
  if (independent != null && now != null && independent - now > 0.1) {
    value -= 25;
    warnings.push(
      `Research rates this pick ${pts(independent - now)} points higher than the market does. The market may know something the research missed.`,
    );
  }
  if (view.books < 3) value -= 10;
  return {
    value: clamp(value, 0, 100),
    note: warnings.length
      ? `${warnings.length} market ${warnings.length === 1 ? "warning" : "warnings"}`
      : `No warning signs across ${view.books} ${view.books === 1 ? "book" : "books"}`,
    warnings,
  };
}

export async function evaluateMatch(
  ctx: SportContext,
  f: Fixture,
  e: FootballEvidence,
  wanted: PricedMarket | null,
  options: RunOptions,
): Promise<Evaluation> {
  const view = readMarket(e.books);
  const earlier =
    view && !options.historicalMode
      ? await ctx.oddsHistory.record(f.key, { at: e.researchedAt, probabilities: view.consensus })
      : null;
  const dossier = present(e, view, earlier);
  const digest = digestOf(dossier, f.home, f.away);
  const audit = auditData(f, e, view, ctx.now());
  const base = {
    dossier,
    digest,
    confidence: audit,
    sources: e.sources,
    searchQueries: e.queries,
  };

  const market = lambdasFromMarket(view);
  const stats = lambdasFromStats(e.home, e.away);
  const nothing = (why: string): Evaluation => ({
    ...base,
    insufficient: why,
    pick: null,
    alternatives: [],
    expectedGoals: null,
    scoreGrid: null,
    winGrid: null,
    score: null,
    reasons: [],
    risks: [],
    warnings: [],
  });
  // An analyst with next to nothing on the sheet would only be guessing.
  if (!market && !stats && audit.score < 25) {
    return nothing("Too little could be verified to put a probability on this match.");
  }

  let analyst: Analyst | null = null;
  const warnings: string[] = [];
  try {
    analyst = await ctx.cache.getOrCreate(
      ["analyst", 1, ctx.config.GEMINI_REASONING_MODEL, digest],
      6 * 3_600_000,
      () =>
        ctx.gemini.structure(
          Analyst,
          `Match: ${f.home} (home) against ${f.away} (away).\nSet the goal expectations.\n\n<fact_sheet>\n${digest}\n</fact_sheet>`,
          { system: ANALYST_SYSTEM, thinking: "medium", signal: ctx.signal },
        ),
    );
  } catch (err) {
    if (ctx.signal?.aborted) throw err;
    warnings.push(`The research analyst step failed (${messageOf(err).slice(0, 120)}).`);
  }

  const analystL = analyst ? { home: analyst.homeGoals, away: analyst.awayGoals } : null;
  const mix = blend(market, stats, analystL);
  if (!mix) return nothing("No estimate could be made for this match.");
  const grid = scoreGrid(mix.l);
  const m = wanted ?? suggestMarket(grid, mix.parts, options.minFairOdds);
  const pick = toPick(grid, m, view, f, wanted === null);

  const withoutMarket = market ? blend(null, stats, analystL) : null;
  const independent = withoutMarket ? price(scoreGrid(withoutMarket.l), m).win : null;
  const check = marketCheck(e, m, view, earlier, independent);
  const squad = squadClarity(e, m);
  const steady = stability(e, m, mix.parts);

  const score = composeScore({
    probability: pick.probability,
    stability: steady,
    clarity: {
      value: squad.value,
      note: squad.notes.length ? capitalise(squad.notes.slice(0, 3).join(", ")) : "No squad concerns found",
    },
    data: { value: audit.score, level: audit.level, missing: audit.missing.length },
    market: check,
  });

  const seen = new Set([pick.code]);
  const alternatives = AUTO_CANDIDATES.map((c) => toPick(grid, c, view, f, false))
    .filter((p) => !seen.has(p.code) && 1 / p.probability >= options.minFairOdds)
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 4);

  const show = [0, 1, 2, 3, 4, 5];
  return {
    ...base,
    insufficient: null,
    pick,
    alternatives,
    expectedGoals: {
      home: Math.round(mix.l.home * 100) / 100,
      away: Math.round(mix.l.away * 100) / 100,
      basis: mix.parts.map((p) => p.name),
    },
    scoreGrid: show.map((h) => show.map((a) => Math.round(grid[h]![a]! * 10_000) / 10_000)),
    winGrid: show.map((h) =>
      show.map((a) => {
        const o = outcome(m, h, a);
        return o.win + o.push / 2;
      }),
    ),
    score,
    reasons: checkReasons(analyst, digest, e),
    risks: (analyst?.risks ?? []).map((r) => stripIds(r).slice(0, 240)),
    warnings: [...warnings, ...check.warnings],
  };
}

const stripIds = (s: string) => s.replace(/\s*\[[A-Z]+\d*(?:[\],\s[]+[A-Z]+\d*)*\]/g, "").trim();
const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Reasons must cite a real source and may not contain a number that is missing from the sheet. */
function checkReasons(a: Analyst | null, digest: string, e: FootballEvidence): Reason[] {
  if (!a) return [];
  const known = new Set(e.sources.map((s) => s.id));
  const sheet = numbersIn(digest);
  return a.reasons.flatMap((r) => {
    const text = stripIds(r.text);
    const sourceIds = [...new Set(r.sourceIds.map((id) => id.replace(/[[\]]/g, "")))].filter((id) => known.has(id));
    const ok = sourceIds.length > 0 && numbersIn(text).every((n) => sheet.some((x) => Math.abs(x - n) < 1e-6));
    return ok ? [{ text: text.slice(0, 280), sourceIds: sourceIds.slice(0, 4) }] : [];
  });
}
