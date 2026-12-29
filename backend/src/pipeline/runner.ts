import { randomUUID } from "node:crypto";
import type { Config } from "../config.js";
import { flipMarket } from "../domain/markets.js";
import type {
  CreateRunInput,
  MatchInput,
  MatchReport,
  MatchStage,
  Run,
  RunOptions,
} from "../domain/types.js";
import { PublicError, messageOf } from "../lib/errors.js";
import { Limiter } from "../lib/limiter.js";
import { normalise } from "../lib/names.js";
import type { JsonStore, TtlCache } from "../lib/store.js";
import type { OddsHistory } from "../model/oddsHistory.js";
import type { GeminiClient } from "../providers/gemini.js";
import type { Evaluation, SportAdapter, SportContext } from "../sports/types.js";
import { selectTop, setTier, byScore } from "./ranking.js";
import { applyAdvocate } from "./scoring.js";

/** How many preliminary leaders face the devil's advocate. */
const CONTENDERS = 8;
/** Bump when prompts or evidence shapes change, so old cache entries are not reused. */
const CACHE_VERSION = 1;
const MINUTE = 60_000;

export interface RunnerDeps {
  config: Config;
  gemini: GeminiClient;
  cache: TtlCache;
  oddsHistory: OddsHistory;
  sports: Map<string, SportAdapter<any>>;
  store: JsonStore;
  now?: () => Date;
}

const blankReport = (input: MatchInput): MatchReport => ({
  id: input.id,
  input,
  status: "failed",
  reason: null,
  fixture: null,
  pick: null,
  alternatives: [],
  expectedGoals: null,
  scoreGrid: null,
  winGrid: null,
  score: null,
  confidence: null,
  dossier: [],
  reasons: [],
  risks: [],
  warnings: [],
  devilsAdvocate: null,
  tier: null,
  rank: null,
  sources: [],
  searchQueries: [],
  researchedAt: null,
});

export class Runner {
  private readonly live = new Map<string, { run: Run; abort: AbortController }>();
  /** Shared by all runs, so two phones cannot double the load. */
  private readonly matches: Limiter;
  private readonly now: () => Date;

  constructor(private readonly deps: RunnerDeps) {
    this.matches = new Limiter(deps.config.MATCH_CONCURRENCY);
    this.now = deps.now ?? (() => new Date());
  }

  async create(input: CreateRunInput): Promise<Run> {
    if (!this.deps.gemini.enabled) {
      throw new PublicError(503, "not_configured", "The server has no GEMINI_API_KEY, so it cannot do research.");
    }
    const sport = this.deps.sports.get(input.sport);
    if (!sport) throw new PublicError(400, "unknown_sport", `"${input.sport}" is not supported yet.`);
    const run: Run = {
      id: randomUUID(),
      sport: sport.id,
      createdAt: this.now().toISOString(),
      finishedAt: null,
      status: "running",
      error: null,
      options: input.options,
      progress: input.matches.map((m) => ({
        id: m.id,
        home: m.home,
        away: m.away,
        stage: "queued",
        message: null,
      })),
      topPicks: [],
      notes: [],
      matches: [],
    };
    const abort = new AbortController();
    this.live.set(run.id, { run, abort });
    await this.deps.store.write(run.id, run);
    void this.execute(run, input.matches, sport, abort.signal).finally(async () => {
      await this.deps.store.write(run.id, run).catch((e) => console.error("Could not save run", e));
      this.live.delete(run.id);
    });
    return run;
  }

  async get(id: string): Promise<Run | null> {
    return this.live.get(id)?.run ?? (await this.deps.store.read<Run>(id));
  }

  cancel(id: string): boolean {
    const job = this.live.get(id);
    job?.abort.abort();
    return Boolean(job);
  }

  /** After a restart, runs that were in progress cannot continue. Say so instead of hanging. */
  async recover(): Promise<void> {
    for (const id of await this.deps.store.ids()) {
      const run = await this.deps.store.read<Run>(id);
      if (!run) continue;
      if (run.status === "running" && !this.live.has(id)) {
        run.status = "failed";
        run.error = "The server restarted during this run. Start it again. Finished research is reused.";
        run.finishedAt = this.now().toISOString();
        await this.deps.store.write(id, run);
      } else if (Date.now() - Date.parse(run.createdAt) > 14 * 24 * 60 * MINUTE) {
        await this.deps.store.remove(id);
      }
    }
  }

  private async execute(
    run: Run,
    inputs: MatchInput[],
    sport: SportAdapter<any>,
    signal: AbortSignal,
  ): Promise<void> {
    const { config, gemini, cache, oddsHistory } = this.deps;
    const ctx: SportContext = { config, gemini, cache, oddsHistory, now: this.now, signal };
    const evaluations = new Map<string, Evaluation>();
    const stage = (id: string, s: MatchStage, message: string | null = null) => {
      const p = run.progress.find((x) => x.id === id)!;
      p.stage = s;
      p.message = message;
    };

    try {
      const reports = await Promise.all(
        inputs.map((input) =>
          this.matches.run(async () => {
            if (signal.aborted) throw signal.reason;
            const report = blankReport(input);
            try {
              const ev = await this.analyse(ctx, sport, input, report, run.options, (s) => stage(input.id, s));
              if (ev) evaluations.set(input.id, ev);
            } catch (e) {
              if (signal.aborted) throw e;
              report.status = "failed";
              report.reason = `Research failed. ${messageOf(e).slice(0, 240)}`;
            }
            const final = report.status === "ranked" ? "done" : report.status;
            stage(input.id, final, report.reason);
            return report;
          }),
        ),
      );

      await this.challengeContenders(ctx, sport, reports, evaluations, run.options, stage);

      const top = selectTop(reports, run.options.allowSameMatchPicks);
      top.forEach((r, i) => (r.rank = (i + 1) as 1 | 2 | 3));
      run.topPicks = top.map((r) => r.id);
      run.matches = [
        ...top,
        ...reports.filter((r) => r.status === "ranked" && !r.rank).sort(byScore),
        ...reports.filter((r) => r.status !== "ranked"),
      ];
      run.notes = summarise(run.options, reports, top);
      const failed = reports.filter((r) => r.status === "failed");
      if (failed.length === reports.length) {
        run.status = "failed";
        run.error = failed[0]?.reason ?? "Every match failed.";
      } else {
        run.status = "complete";
      }
    } catch (e) {
      if (signal.aborted) {
        run.status = "cancelled";
        run.error = "Cancelled.";
      } else {
        console.error("Run failed", e);
        run.status = "failed";
        run.error = "The run stopped on an unexpected server error.";
      }
    }
    run.finishedAt = this.now().toISOString();
  }

  /** Stages A to D for one match. Returns null when the match is skipped. */
  private async analyse(
    ctx: SportContext,
    sport: SportAdapter<any>,
    input: MatchInput,
    report: MatchReport,
    options: RunOptions,
    stage: (s: MatchStage) => void,
  ): Promise<Evaluation | null> {
    const ttl = this.deps.config.RESEARCH_CACHE_TTL_MINUTES * MINUTE;
    const refresh = options.forceRefresh;
    const now = this.now().getTime();

    /* Stage A */
    stage("verifying");
    const v = await ctx.cache.getOrCreate(
      [
        "verify", CACHE_VERSION, sport.id, normalise(input.home), normalise(input.away),
        input.league?.toLowerCase() ?? null, input.date ?? null, options.historicalMode,
      ],
      (r) => {
        if (!r.fixture) return Math.min(ttl, 10 * MINUTE);
        // Expire at kickoff at the latest, so a cached "upcoming" cannot outlive the truth.
        const left = r.fixture.kickoffUtc ? Date.parse(r.fixture.kickoffUtc) - now : ttl;
        return left > 0 ? Math.min(ttl, left) : Math.min(ttl, 5 * MINUTE);
      },
      () => sport.verify(ctx, input, options),
      { refresh },
    );
    report.warnings.push(...v.warnings);
    report.fixture = v.fixture;
    report.sources = v.sources;
    const skip = (reason: string) => {
      report.status = "skipped";
      report.reason = reason;
      return null;
    };
    if (!v.fixture) {
      return skip("No source confirms this fixture. Check the spelling, or add the league and date.");
    }
    const f = v.fixture;
    if (f.status === "postponed" || f.status === "cancelled") return skip(`This match is ${f.status}.`);
    if (!options.historicalMode) {
      if (f.status === "finished") return skip("Already played. Turn on historical mode to analyse it anyway.");
      if (f.status === "live") {
        return skip("Already kicked off, so a pre-match estimate no longer applies.");
      }
    } else if (f.status === "finished" || f.status === "live") {
      report.warnings.push(
        "Historical mode: pages, tables and odds from after kickoff can leak into this estimate, so do not read it as a true test.",
      );
    }
    let market = input.market;
    if (v.swapped) {
      market = flipMarket(market);
      report.warnings.push(
        `${f.home} are the home team, so home and away were switched${input.market.kind === "auto" ? "" : " and your pick follows the same team"}.`,
      );
    }

    /* Stages B and C */
    stage("researching");
    const kickoffIn = f.kickoffUtc ? Date.parse(f.kickoffUtc) - now : Infinity;
    const evidence = await ctx.cache.getOrCreate(
      ["research", CACHE_VERSION, sport.id, f.key, options.historicalMode, Object.keys(f.refs).sort()],
      // Lineups land about an hour before kickoff, so research goes stale faster then.
      kickoffIn > 0 && kickoffIn < 3 * 60 * MINUTE ? Math.min(ttl, 15 * MINUTE) : ttl,
      () => sport.research(ctx, f, options),
      { refresh },
    );
    report.researchedAt = (evidence as { researchedAt?: string }).researchedAt ?? this.now().toISOString();

    /* Stage D */
    stage("scoring");
    const ev = await sport.evaluate(ctx, f, evidence, market.kind === "auto" ? null : market, options);
    const { insufficient, digest: _digest, warnings, sources, ...rest } = ev;
    Object.assign(report, rest);
    report.warnings.push(...warnings);
    const known = new Set(sources.map((s) => s.id));
    report.sources = [...sources, ...v.sources.filter((s) => !known.has(s.id))];
    if (insufficient) return skip(insufficient);
    report.status = "ranked";
    setTier(report);
    return ev;
  }

  /**
   * Challenge the leaders, then keep going until every match in the top three has been
   * challenged. Otherwise a downgrade could lift an unchallenged match onto the podium.
   */
  private async challengeContenders(
    ctx: SportContext,
    sport: SportAdapter<any>,
    reports: MatchReport[],
    evaluations: Map<string, Evaluation>,
    options: RunOptions,
    stage: (id: string, s: MatchStage, message?: string | null) => void,
  ): Promise<void> {
    const done = new Set<string>();
    const challenge = (r: MatchReport) =>
      this.matches.run(async () => {
        done.add(r.id);
        stage(r.id, "challenging");
        try {
          r.devilsAdvocate = await sport.challenge(ctx, r.fixture!, evaluations.get(r.id)!);
          r.score = applyAdvocate(r.score!, r.devilsAdvocate);
        } catch (e) {
          if (ctx.signal?.aborted) throw e;
          r.warnings.push("The devil's advocate check failed, so this pick was not stress-tested.");
          r.score = {
            ...r.score!,
            penalties: [...r.score!.penalties, { label: "Not stress-tested", points: 6 }],
            total: Math.max(0, Math.round((r.score!.total - 6) * 10) / 10),
          };
        }
        setTier(r);
        stage(r.id, "done");
      });

    let next = reports
      .filter((r) => r.status === "ranked")
      .sort(byScore)
      .slice(0, CONTENDERS);
    while (next.length) {
      await Promise.all(next.map(challenge));
      next = selectTop(reports, options.allowSameMatchPicks).filter((r) => !done.has(r.id));
    }
  }
}

function summarise(options: RunOptions, reports: MatchReport[], top: MatchReport[]): string[] {
  const notes: string[] = [];
  const ranked = reports.filter((r) => r.status === "ranked").length;
  const skipped = reports.filter((r) => r.status === "skipped").length;
  const failed = reports.filter((r) => r.status === "failed").length;
  if (ranked && top.length < 3) {
    notes.push(
      top.length === 0
        ? "No match in this queue is strong enough to pick."
        : `Only ${top.length} of ${ranked} ranked ${ranked === 1 ? "match" : "matches"} made the list. The rest are too risky or repeat a fixture.`,
    );
  }
  if (top[0] && top[0].tier! >= 3) {
    notes.push("This is a weak queue. Even the best pick here is only moderate.");
  }
  if (skipped) notes.push(`${skipped} ${skipped === 1 ? "match was" : "matches were"} skipped.`);
  if (failed) notes.push(`${failed} ${failed === 1 ? "match" : "matches"} could not be researched.`);
  if (options.historicalMode) notes.push("Historical mode was on.");
  return notes;
}
