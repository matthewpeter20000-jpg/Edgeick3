import { z } from "zod";
import type { Fixture, RunOptions, Source } from "../../domain/types.js";
import { messageOf } from "../../lib/errors.js";
import { Grounding } from "../../lib/grounding.js";
import { normalise } from "../../lib/names.js";
import type { Research } from "../../providers/gemini.js";
import type { Absence, FixtureProvider, ProviderBundle } from "../../providers/types.js";
import type { SportContext } from "../types.js";
import {
  METRICS,
  TEAM_TOPICS,
  emptyTeam,
  type FootballEvidence,
  type Metric,
} from "./evidence.js";
import { applyResults, ordinal } from "./form.js";
import {
  EXTRACT_SYSTEM,
  RESEARCH_SYSTEM,
  newsExtractPrompt,
  newsPrompt,
  oddsPrompt,
  statsExtractPrompt,
  statsPrompt,
} from "./prompts.js";

const ids = z.array(z.string());
const team = z.enum(["home", "away"]);

const StatsExtract = z.object({
  metrics: z.array(z.object({ team, metric: z.enum(METRICS), value: z.number(), sourceIds: ids })),
  notes: z.array(
    z.object({
      team: z.enum(["home", "away", "match"]),
      topic: z.enum([
        "last5", "last10", "venue_form", "opponent_strength", "league_position",
        "h2h", "tactical", "set_pieces", "line_movement",
      ]),
      text: z.string(),
      sourceIds: ids,
    }),
  ),
  meetings: z.array(
    z.object({
      date: z.string().describe("YYYY-MM-DD, or YYYY if that is all the notes give"),
      home: z.string(),
      away: z.string(),
      homeGoals: z.number().int(),
      awayGoals: z.number().int(),
      sourceIds: ids,
    }),
  ),
  odds: z.array(
    z.object({
      outcome: z.enum(["W1", "X", "W2", "O2.5", "U2.5", "BTTS-Y", "BTTS-N"]),
      price: z.number(),
      bookmaker: z.string().nullable(),
      opening: z.boolean(),
      sourceIds: ids,
    }),
  ),
});

const NewsExtract = z.object({
  absences: z.array(
    z.object({
      team,
      player: z.string(),
      reason: z.string(),
      status: z.enum(["out", "suspended", "international_duty", "doubtful", "returning"]),
      role: z.enum(["goalkeeper", "defender", "midfielder", "playmaker", "striker", "unknown"]),
      regularStarter: z.boolean().nullable(),
      sourceIds: ids,
    }),
  ),
  squadChecked: z.object({ home: z.boolean(), away: z.boolean() }),
  lineups: z.array(z.object({ team, confirmed: z.boolean(), players: z.array(z.string()), sourceIds: ids })),
  restDays: z.array(z.object({ team, days: z.number().int(), sourceIds: ids })),
  rotationRisk: z.array(z.object({ team, level: z.enum(["low", "medium", "high"]), sourceIds: ids })),
  notes: z.array(
    z.object({
      team: z.enum(["home", "away", "match"]),
      topic: z.enum([
        "squad_news", "rest", "congestion", "motivation", "manager", "rotation",
        "weather", "pitch", "referee", "derby",
      ]),
      text: z.string(),
      sourceIds: ids,
    }),
  ),
  isDerby: z.boolean(),
  conflicts: z.array(z.string()),
});

type StatsExtract = z.infer<typeof StatsExtract>;
type NewsExtract = z.infer<typeof NewsExtract>;

const HIGH_IMPACT = new Set(["goalkeeper", "striker", "playmaker"]);

/** Plausible ranges. A value outside them was misread, for example a season total as an average. */
const RANGE: Record<Metric, [number, number]> = {
  goals_for: [0, 5], goals_against: [0, 5], venue_goals_for: [0, 5], venue_goals_against: [0, 5],
  clean_sheet_pct: [0, 100], btts_pct: [0, 100], over25_pct: [0, 100],
  xg_for: [0, 4.5], xg_against: [0, 4.5], shots_on_target: [0, 12],
  big_chances_created: [0, 8], big_chances_conceded: [0, 8],
};

export async function researchMatch(
  ctx: SportContext,
  providers: FixtureProvider[],
  f: Fixture,
  options: RunOptions,
): Promise<FootballEvidence> {
  const now = ctx.now();
  const gaps: string[] = [];

  const bundles = (
    await Promise.all(
      providers.map(async (p) => {
        const refs = f.refs[p.id];
        if (!refs) return null;
        try {
          return await p.gather({ home: f.home, away: f.away, kickoffUtc: f.kickoffUtc, refs }, ctx.signal);
        } catch (e) {
          if (ctx.signal?.aborted) throw e;
          gaps.push(`${p.label} (${messageOf(e).slice(0, 120)})`);
          return null;
        }
      }),
    )
  ).filter((b): b is ProviderBundle => b !== null);

  const haveBooks = bundles.some((b) => (b.books ?? []).some((x) => x.prices.W1 && x.prices.X && x.prices.W2));
  const sweep = async (what: string, prefix: string, prompt: string): Promise<Research | null> => {
    try {
      return await ctx.gemini.research(prompt, { prefix, system: RESEARCH_SYSTEM, signal: ctx.signal });
    } catch (e) {
      if (ctx.signal?.aborted) throw e;
      gaps.push(`${what} (${messageOf(e).slice(0, 120)})`);
      return null;
    }
  };
  const h = options.historicalMode;
  const [stats, news, odds] = await Promise.all([
    sweep("Web research on form and statistics", "S", statsPrompt(f, now, h)),
    sweep("Web research on team news", "N", newsPrompt(f, now, h)),
    haveBooks ? null : sweep("Web research on odds", "M", oddsPrompt(f, now, h)),
  ]);
  if (!stats && !news && !bundles.length) {
    throw new Error(gaps[0] ?? "No research source answered");
  }

  // A separate request with no tools turns the notes into fields.
  const extract = async <S extends z.ZodType>(what: string, schema: S, prompt: string): Promise<z.infer<S> | null> => {
    try {
      return await ctx.gemini.structure(schema, prompt, { system: EXTRACT_SYSTEM, signal: ctx.signal });
    } catch (e) {
      if (ctx.signal?.aborted) throw e;
      gaps.push(`${what} (${messageOf(e).slice(0, 120)})`);
      return null;
    }
  };
  const statNotes = [stats, odds].filter((r): r is Research => r !== null);
  const [statsX, newsX] = await Promise.all([
    statNotes.length
      ? extract("Reading the statistics notes", StatsExtract, statsExtractPrompt(f, statNotes.map((r) => r.text).join("\n\n")))
      : null,
    news ? extract("Reading the team news notes", NewsExtract, newsExtractPrompt(f, news.text)) : null,
  ]);

  const evidence = assemble(f, bundles, [...statNotes, ...(news ? [news] : [])], statsX, newsX, now);
  evidence.gaps.unshift(...gaps);
  return evidence;
}

/** Merge provider data with checked web claims. Provider data wins where both exist. */
export function assemble(
  f: Fixture,
  bundles: ProviderBundle[],
  research: Research[],
  stats: StatsExtract | null,
  news: NewsExtract | null,
  now: Date,
): FootballEvidence {
  const g = new Grounding(research);
  const e: FootballEvidence = {
    home: emptyTeam(),
    away: emptyTeam(),
    match: {},
    meetings: [],
    isDerby: false,
    books: [],
    booksSource: null,
    openingOdds: {},
    conflicts: [],
    gaps: bundles.flatMap((b) => b.gaps.map((x) => `${b.source.title}: ${x}`)),
    rejectedClaims: 0,
    sources: [],
    queries: [...new Set(research.flatMap((r) => r.queries))],
    researchedAt: now.toISOString(),
  };
  const teams = [f.home, f.away];

  /* Structured providers */
  for (const b of bundles) {
    const src = b.source.id;
    const ranks = b.standings?.ranks ?? {};
    for (const side of ["home", "away"] as const) {
      const t = e[side];
      const rows = side === "home" ? b.homeResults : b.awayResults;
      if (rows?.length && !t.results.length) {
        const name = mostFrequentTeam(rows) ?? f[side];
        applyResults(t, name, side, rows, ranks, src);
        // football-data.org covers only some competitions, so a cup tie could be missing there.
        if (f.kickoffUtc && b.source.via === "api-football") {
          const days = Math.round((Date.parse(f.kickoffUtc.slice(0, 10)) - Date.parse(rows[0]!.date)) / 86_400_000);
          if (days >= 0 && days < 60) t.restDays = { value: days, sourceIds: [src] };
        }
      }
      const s = b.standings?.[side];
      if (s && !t.standing) {
        t.standing = s;
        t.topics.league_position = {
          value: `${ordinal(s.rank)} of ${s.teams}, ${s.points} points from ${s.played}`,
          sourceIds: [src],
        };
      }
      if (b.absences && !t.absencesChecked) {
        t.absences = b.absences[side];
        t.absencesChecked = true;
      }
      if (b.lineups && !t.lineup) t.lineup = { ...b.lineups[side], confirmed: true, sourceIds: [src] };
      const m = b.matchStats?.[side];
      if (m?.xgFor != null) t.metrics.xg_for = { value: round(m.xgFor), sourceIds: [src] };
      if (m?.xgAgainst != null) t.metrics.xg_against = { value: round(m.xgAgainst), sourceIds: [src] };
      if (m?.shotsOnTarget != null) t.metrics.shots_on_target = { value: round(m.shotsOnTarget), sourceIds: [src] };
    }
    if (b.h2h?.length && !e.meetings.length) e.meetings = b.h2h.map((r) => ({ ...r, sourceIds: [src] }));
    if (b.referee && !e.match.referee) e.match.referee = { value: b.referee, sourceIds: [src] };
    if (b.books?.length && !e.books.length) {
      e.books = b.books;
      e.booksSource = src;
    }
  }

  /* Web claims, each one checked against the cited passages */
  for (const m of stats?.metrics ?? []) {
    const t = e[m.team];
    const [lo, hi] = RANGE[m.metric];
    if (t.metrics[m.metric] || m.value < lo || m.value > hi) continue;
    const sourceIds = g.number(m);
    if (sourceIds.length) t.metrics[m.metric] = { value: m.value, sourceIds };
  }
  const note = (n: { team: "home" | "away" | "match"; topic: string; text: string; sourceIds: string[] }) => {
    const isTeamTopic = (TEAM_TOPICS as readonly string[]).includes(n.topic);
    if (isTeamTopic !== (n.team !== "match")) return;
    const slot: Partial<Record<string, { value: string; sourceIds: string[] }>> =
      n.team === "match" ? e.match : e[n.team].topics;
    if (slot[n.topic] || !n.text.trim() || /^not (found|verified|available)/i.test(n.text)) return;
    const sourceIds = g.statement(n, teams);
    if (sourceIds.length) slot[n.topic] = { value: n.text.trim().slice(0, 240), sourceIds };
  };
  stats?.notes.forEach(note);
  news?.notes.forEach(note);

  if (!e.meetings.length) {
    for (const m of (stats?.meetings ?? []).slice(0, 6)) {
      const text = `${m.homeGoals} ${m.awayGoals}`;
      const sourceIds = g.statement({ text, sourceIds: m.sourceIds }, teams);
      if (sourceIds.length) e.meetings.push({ ...m, sourceIds });
    }
  }

  for (const side of ["home", "away"] as const) {
    const t = e[side];
    const web: Absence[] = [];
    for (const a of (news?.absences ?? []).filter((x) => x.team === side)) {
      const sourceIds = g.person(a);
      if (!sourceIds.length) continue;
      web.push({
        player: a.player,
        reason: a.reason.slice(0, 100),
        status: a.status,
        role: a.role,
        highImpact: a.status !== "returning" && a.regularStarter !== false && HIGH_IMPACT.has(a.role),
        sourceIds,
      });
    }
    t.absences = mergeAbsences(t.absences, web);
    if (web.length || (news?.squadChecked[side] && news.notes.some((n) => n.team === side && n.topic === "squad_news" && n.sourceIds.some((id) => g.sources.some((s) => s.id === id))))) {
      t.absencesChecked = true;
    }
    const line = news?.lineups.find((l) => l.team === side);
    if (line && !t.lineup && line.players.length >= 9) {
      const backed = line.players.filter((p) => g.person({ player: p, sourceIds: line.sourceIds }).length);
      if (backed.length >= 9) {
        t.lineup = {
          players: backed.slice(0, 11),
          formation: null,
          confirmed: line.confirmed,
          sourceIds: g.person({ player: backed[0]!, sourceIds: line.sourceIds }),
        };
      }
    }
    const rest = news?.restDays.find((r) => r.team === side);
    if (rest && !t.restDays && rest.days >= 0 && rest.days < 60) {
      const sourceIds = g.number({ value: rest.days, sourceIds: rest.sourceIds });
      if (sourceIds.length) t.restDays = { value: rest.days, sourceIds };
    }
    const rotation = news?.rotationRisk.find((r) => r.team === side);
    const known = rotation?.sourceIds.filter((id) => g.sources.some((s) => s.id === id)) ?? [];
    if (rotation && known.length) t.rotationRisk = { value: rotation.level, sourceIds: known.slice(0, 3) };
  }
  e.isDerby = Boolean(news?.isDerby && e.match.derby);

  if (!e.books.length) {
    const byBook = new Map<string, Record<string, number>>();
    const used = new Set<string>();
    for (const o of stats?.odds ?? []) {
      if (!(o.price > 1 && o.price < 100)) continue;
      const sourceIds = g.number({ value: o.price, sourceIds: o.sourceIds });
      if (!sourceIds.length) continue;
      if (o.opening) {
        e.openingOdds[o.outcome] ??= { value: o.price, sourceIds };
        continue;
      }
      const book = o.bookmaker?.trim() || sourceIds[0]!;
      const prices = byBook.get(book) ?? {};
      prices[o.outcome] ??= o.price;
      byBook.set(book, prices);
      used.add(sourceIds[0]!);
    }
    e.books = [...byBook].map(([book, prices]) => ({ book, sharp: /pinnacle|betfair ex/i.test(book), prices }));
    if (e.books.length) e.booksSource = [...used][0] ?? null;
  }

  e.conflicts = (news?.conflicts ?? []).map((c) => c.slice(0, 200)).slice(0, 5);
  e.rejectedClaims = g.rejected;

  const provider: Source[] = bundles.map((b) => b.source);
  e.sources = [...provider, ...g.sources];
  return e;
}

/** The team every row has in common is the one the results belong to. */
function mostFrequentTeam(rows: { home: string; away: string }[]): string | null {
  const count = new Map<string, number>();
  for (const r of rows) for (const n of [r.home, r.away]) count.set(n, (count.get(n) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

const surname = (n: string) => normalise(n).split(" ").at(-1) ?? n;

export function mergeAbsences(api: Absence[], web: Absence[]): Absence[] {
  const out = api.map((a) => ({ ...a }));
  for (const w of web) {
    const same = out.find((a) => surname(a.player) === surname(w.player));
    if (!same) {
      out.push(w);
      continue;
    }
    // The provider knows who is out; the news adds the player's role.
    if (same.role === "unknown") same.role = w.role;
    same.highImpact ||= w.highImpact;
    same.sourceIds = [...new Set([...same.sourceIds, ...w.sourceIds])];
  }
  return out;
}

const round = (n: number) => Math.round(n * 100) / 100;

