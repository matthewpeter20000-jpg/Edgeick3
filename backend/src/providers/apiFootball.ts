import { z } from "zod";
import type { Config } from "../config.js";
import type { FixtureStatus } from "../domain/types.js";
import { UpstreamError } from "../lib/errors.js";
import { fetchJson } from "../lib/http.js";
import { matchFixture, similarity } from "../lib/names.js";
import {
  attempt,
  type Absence,
  type BookPrices,
  type FixtureProvider,
  type FixtureQuery,
  type MatchAverages,
  type ProviderBundle,
  type ProviderFixture,
  type ResultRow,
} from "./types.js";

const Envelope = z.looseObject({
  errors: z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())]).optional(),
  response: z.array(z.unknown()).default([]),
});

const Team = z.looseObject({ id: z.number(), name: z.string() });
const FixtureRow = z.looseObject({
  fixture: z.looseObject({
    id: z.number(),
    referee: z.string().nullish(),
    date: z.string(),
    venue: z.looseObject({ name: z.string().nullish(), city: z.string().nullish() }).nullish(),
    status: z.looseObject({ short: z.string() }),
  }),
  league: z.looseObject({
    id: z.number(),
    name: z.string(),
    country: z.string().nullish(),
    season: z.number(),
  }),
  teams: z.looseObject({ home: Team, away: Team }),
  goals: z.looseObject({ home: z.number().nullable(), away: z.number().nullable() }),
});
type FixtureRow = z.infer<typeof FixtureRow>;

const LIVE = new Set(["1H", "HT", "2H", "ET", "BT", "P", "SUSP", "INT", "LIVE"]);
const DONE = new Set(["FT", "AET", "PEN", "AWD", "WO"]);
function statusOf(short: string): FixtureStatus {
  if (short === "NS" || short === "TBD") return "upcoming";
  if (LIVE.has(short)) return "live";
  if (DONE.has(short)) return "finished";
  if (short === "PST") return "postponed";
  if (short === "CANC" || short === "ABD") return "cancelled";
  return "unknown";
}

/** Bookmaker names API-Football uses for low-margin books. */
const SHARP = new Set(["pinnacle", "betfair", "sbo", "sbobet"]);

const day = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

export class ApiFootball implements FixtureProvider {
  readonly id = "api-football" as const;
  readonly label = "API-Football";

  constructor(private readonly config: Config) {}

  get enabled(): boolean {
    return Boolean(this.config.API_FOOTBALL_KEY);
  }

  private async get(
    path: string,
    params: Record<string, string | number>,
    signal?: AbortSignal,
  ): Promise<unknown[]> {
    const url = new URL(path, this.config.API_FOOTBALL_BASE_URL);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    const { data } = await fetchJson(url.toString(), {
      provider: this.label,
      headers: { "x-apisports-key": this.config.API_FOOTBALL_KEY! },
      signal,
      timeoutMs: 20_000,
      retries: 2,
      baseDelayMs: this.config.RETRY_BASE_DELAY_MS,
    });
    const body = Envelope.parse(data);
    // Quota and plan problems arrive as HTTP 200 with an `errors` object.
    const errors = Object.values(body.errors ?? {});
    if (errors.length) throw new UpstreamError(this.label, 200, errors.map(String).join(" ").slice(0, 200));
    return body.response;
  }

  private async findTeams(name: string, signal?: AbortSignal): Promise<z.infer<typeof Team>[]> {
    // The search accepts letters, digits and spaces only, three characters or more.
    const term = name
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/[^a-zA-Z0-9 ]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (term.length < 3) return [];
    const rows = await this.get("/teams", { search: term }, signal);
    const teams = rows.map((r) => z.looseObject({ team: Team }).parse(r).team);
    if (!teams.length && term.includes(" ")) {
      const longest = term.split(" ").sort((a, b) => b.length - a.length)[0]!;
      if (longest.length >= 4) return this.findTeams(longest, signal);
    }
    return teams
      .map((t) => ({ t, s: similarity(name, t.name) }))
      .filter((x) => x.s >= 0.75)
      .sort((a, b) => b.s - a.s)
      .slice(0, 3)
      .map((x) => x.t);
  }

  async findFixture(q: FixtureQuery, signal?: AbortSignal): Promise<ProviderFixture | null> {
    for (const team of await this.findTeams(q.home, signal)) {
      let rows: unknown[];
      if (q.date) {
        const d = new Date(`${q.date}T12:00:00Z`);
        rows = await this.around(team.id, addDays(d, -1), addDays(d, 1), signal);
      } else {
        // `next` needs a paid plan; a date window works on every plan.
        rows = await this.get("/fixtures", { team: team.id, next: 15 }, signal).catch((e) => {
          if (signal?.aborted) throw e;
          return this.around(team.id, addDays(q.now, -1), addDays(q.now, 14), signal);
        });
      }
      const fixtures = rows.map((r) => FixtureRow.parse(r));
      const hit = matchFixture(q.home, q.away, fixtures, (f) => ({
        home: f.teams.home.name,
        away: f.teams.away.name,
      }));
      if (hit) return toFixture(hit.item, hit.swapped);
    }
    return null;
  }

  /** Fixtures between two dates. The API wants a season, which is the year the season began. */
  private async around(teamId: number, from: Date, to: Date, signal?: AbortSignal): Promise<unknown[]> {
    const year = from.getUTCFullYear();
    const seasons = from.getUTCMonth() >= 6 ? [year] : [year - 1, year];
    const out: unknown[] = [];
    for (const season of seasons) {
      out.push(
        ...(await this.get("/fixtures", { team: teamId, season, from: day(from), to: day(to) }, signal)),
      );
    }
    return out;
  }

  async gather(
    f: { home: string; away: string; kickoffUtc: string | null; refs: Record<string, string | number> },
    signal?: AbortSignal,
  ): Promise<ProviderBundle> {
    const gaps: string[] = [];
    const { fixtureId, homeId, awayId, leagueId, season } = f.refs as Record<string, number>;
    const before = f.kickoffUtc ? new Date(f.kickoffUtc) : new Date();

    const recent = async (teamId: number) => {
      const byDate = () => this.around(teamId, addDays(before, -120), before, signal);
      // `last` counts back from today, which is the wrong end for a match already played.
      const past = before.getTime() < Date.now() - 86_400_000;
      const rows = past
        ? await byDate()
        : await this.get("/fixtures", { team: teamId, last: 15 }, signal).catch((e) => {
            if (signal?.aborted) throw e;
            return byDate();
          });
      return rows
        .map((r) => FixtureRow.parse(r))
        .filter((r) => DONE.has(r.fixture.status.short) && new Date(r.fixture.date) < before)
        .sort((a, b) => b.fixture.date.localeCompare(a.fixture.date))
        .slice(0, 10);
    };

    const [homeRows, awayRows, h2h, injuries, lineups, standings, odds] = await Promise.all([
      attempt(gaps, `${f.home} results`, signal, () => recent(homeId!)),
      attempt(gaps, `${f.away} results`, signal, () => recent(awayId!)),
      attempt(gaps, "Head-to-head", signal, () =>
        this.get("/fixtures/headtohead", { h2h: `${homeId}-${awayId}` }, signal),
      ),
      attempt(gaps, "Injury list", signal, () => this.get("/injuries", { fixture: fixtureId! }, signal)),
      attempt(gaps, "Lineups", signal, () => this.get("/fixtures/lineups", { fixture: fixtureId! }, signal)),
      attempt(gaps, "League table", signal, () =>
        this.get("/standings", { league: leagueId!, season: season! }, signal),
      ),
      attempt(gaps, "Bookmaker odds", signal, () => this.get("/odds", { fixture: fixtureId! }, signal)),
    ]);

    const bundle: ProviderBundle = {
      source: {
        id: "AF",
        title: "API-Football",
        url: "https://www.api-football.com/",
        via: "api-football",
      },
      gaps,
    };
    if (f.refs.referee) bundle.referee = String(f.refs.referee);
    if (homeRows?.length) bundle.homeResults = homeRows.map(toResult);
    if (awayRows?.length) bundle.awayResults = awayRows.map(toResult);
    if (h2h) {
      bundle.h2h = h2h
        .map((r) => FixtureRow.parse(r))
        .filter((r) => DONE.has(r.fixture.status.short) && new Date(r.fixture.date) < before)
        .sort((a, b) => b.fixture.date.localeCompare(a.fixture.date))
        .slice(0, 6)
        .map(toResult);
    }
    if (injuries?.length) {
      // An empty list can mean "nobody injured" or "league not covered", so it proves nothing.
      const Injury = z.looseObject({
        player: z.looseObject({ name: z.string(), type: z.string().nullish(), reason: z.string().nullish() }),
        team: Team,
      });
      const all = injuries.map((r) => Injury.parse(r));
      const side = (id: number): Absence[] => {
        const seen = new Set<string>();
        return all
          .filter((i) => i.team.id === id && !seen.has(i.player.name) && seen.add(i.player.name))
          .map((i) => ({
            player: i.player.name,
            reason: i.player.reason ?? "Not stated",
            status: /suspend|card/i.test(i.player.reason ?? "")
              ? "suspended"
              : /questionable/i.test(i.player.type ?? "")
                ? "doubtful"
                : /national|international/i.test(i.player.reason ?? "")
                  ? "international_duty"
                  : "out",
            role: "unknown",
            highImpact: false,
            sourceIds: ["AF"],
          }));
      };
      bundle.absences = { home: side(homeId!), away: side(awayId!) };
    }
    if (lineups && lineups.length === 2) {
      const Lineup = z.looseObject({
        team: Team,
        formation: z.string().nullish(),
        startXI: z.array(z.looseObject({ player: z.looseObject({ name: z.string().nullish() }) })),
      });
      const both = lineups.map((r) => Lineup.parse(r));
      const sheet = (id: number) => {
        const l = both.find((x) => x.team.id === id);
        return {
          players: (l?.startXI ?? []).map((p) => p.player.name).filter((n): n is string => Boolean(n)),
          formation: l?.formation ?? null,
        };
      };
      const home = sheet(homeId!);
      const away = sheet(awayId!);
      if (home.players.length >= 11 && away.players.length >= 11) bundle.lineups = { home, away };
    }
    if (standings?.length) {
      const Table = z.looseObject({
        league: z.looseObject({
          standings: z.array(
            z.array(
              z.looseObject({
                rank: z.number(),
                team: Team,
                points: z.number(),
                all: z.looseObject({ played: z.number() }),
              }),
            ),
          ),
        }),
      });
      const groups = Table.parse(standings[0]).league.standings;
      const group = groups.find((g) => g.some((r) => r.team.id === homeId)) ?? groups[0] ?? [];
      const pick = (id: number) => {
        const r = group.find((x) => x.team.id === id);
        return r
          ? { rank: r.rank, points: r.points, played: r.all.played, teams: group.length }
          : null;
      };
      bundle.standings = {
        home: pick(homeId!),
        away: pick(awayId!),
        ranks: Object.fromEntries(group.map((r) => [r.team.name, r.rank])),
      };
    }
    if (odds?.length) bundle.books = parseOdds(odds[0]);

    if (this.config.API_FOOTBALL_MATCH_STATS) {
      const averages = async (rows: FixtureRow[] | undefined, id: number) =>
        rows?.length ? this.averages(rows.slice(0, 5), id, signal) : null;
      bundle.matchStats = {
        home: (await attempt(gaps, `${f.home} match statistics`, signal, () => averages(homeRows, homeId!))) ?? null,
        away: (await attempt(gaps, `${f.away} match statistics`, signal, () => averages(awayRows, awayId!))) ?? null,
      };
    }
    return bundle;
  }

  private async averages(
    rows: FixtureRow[],
    teamId: number,
    signal?: AbortSignal,
  ): Promise<MatchAverages | null> {
    const Stats = z.looseObject({
      team: Team,
      statistics: z.array(
        z.looseObject({ type: z.string(), value: z.union([z.number(), z.string()]).nullable() }),
      ),
    });
    const xgFor: number[] = [];
    const xgAgainst: number[] = [];
    const sot: number[] = [];
    for (const row of rows) {
      const teams = (await this.get("/fixtures/statistics", { fixture: row.fixture.id }, signal)).map((r) =>
        Stats.parse(r),
      );
      const read = (mine: boolean, type: string) => {
        const t = teams.find((x) => (x.team.id === teamId) === mine);
        const v = t?.statistics.find((s) => s.type === type)?.value;
        const n = v == null ? NaN : Number(v);
        return Number.isFinite(n) ? n : null;
      };
      const push = (list: number[], v: number | null) => v != null && list.push(v);
      push(xgFor, read(true, "expected_goals"));
      push(xgAgainst, read(false, "expected_goals"));
      push(sot, read(true, "Shots on Goal"));
    }
    // An average over one or two games says little, so ask for at least three.
    const mean = (v: number[]) => (v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : null);
    return {
      games: rows.length,
      xgFor: mean(xgFor),
      xgAgainst: mean(xgAgainst),
      shotsOnTarget: mean(sot),
    };
  }
}

const toResult = (r: FixtureRow): ResultRow => ({
  date: r.fixture.date.slice(0, 10),
  home: r.teams.home.name,
  away: r.teams.away.name,
  homeGoals: r.goals.home ?? 0,
  awayGoals: r.goals.away ?? 0,
});

const toFixture = (r: FixtureRow, swapped: boolean): ProviderFixture => ({
  home: r.teams.home.name,
  away: r.teams.away.name,
  swapped,
  competition: r.league.name,
  country: r.league.country ?? null,
  kickoffUtc: new Date(r.fixture.date).toISOString(),
  venue: [r.fixture.venue?.name, r.fixture.venue?.city].filter(Boolean).join(", ") || null,
  status: statusOf(r.fixture.status.short),
  refs: {
    fixtureId: r.fixture.id,
    homeId: r.teams.home.id,
    awayId: r.teams.away.id,
    leagueId: r.league.id,
    season: r.league.season,
    ...(r.fixture.referee ? { referee: r.fixture.referee } : {}),
  },
});

function parseOdds(row: unknown): BookPrices[] {
  const Odds = z.looseObject({
    bookmakers: z.array(
      z.looseObject({
        name: z.string(),
        bets: z.array(
          z.looseObject({
            name: z.string(),
            values: z.array(
              z.looseObject({ value: z.union([z.string(), z.number()]), odd: z.coerce.number() }),
            ),
          }),
        ),
      }),
    ),
  });
  return Odds.parse(row)
    .bookmakers.map((b) => {
      const prices: Record<string, number> = {};
      for (const bet of b.bets) {
        for (const v of bet.values) {
          const value = String(v.value);
          let code: string | null = null;
          if (bet.name === "Match Winner") {
            code = { Home: "W1", Draw: "X", Away: "W2" }[value] ?? null;
          } else if (bet.name === "Goals Over/Under") {
            const m = /^(Over|Under) (\d+(?:\.\d+)?)$/.exec(value);
            if (m) code = `${m[1] === "Over" ? "O" : "U"}${Number(m[2])}`;
          } else if (bet.name === "Both Teams Score") {
            code = value === "Yes" ? "BTTS-Y" : value === "No" ? "BTTS-N" : null;
          } else if (bet.name === "Double Chance") {
            code = { "Home/Draw": "1X", "Draw/Away": "X2", "Home/Away": "12" }[value] ?? null;
          }
          if (code && v.odd > 1) prices[code] = v.odd;
        }
      }
      return { book: b.name, sharp: SHARP.has(b.name.toLowerCase()), prices };
    })
    .filter((b) => Object.keys(b.prices).length > 0);
}

