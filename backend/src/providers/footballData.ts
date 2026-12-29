import { z } from "zod";
import type { Config } from "../config.js";
import type { FixtureStatus } from "../domain/types.js";
import { fetchJson } from "../lib/http.js";
import { matchFixture } from "../lib/names.js";
import {
  attempt,
  type FixtureProvider,
  type FixtureQuery,
  type ProviderBundle,
  type ProviderFixture,
  type ResultRow,
} from "./types.js";

const Team = z.looseObject({ id: z.number(), name: z.string(), shortName: z.string().nullish() });
const Match = z.looseObject({
  id: z.number(),
  utcDate: z.string(),
  status: z.string(),
  venue: z.string().nullish(),
  area: z.looseObject({ name: z.string().nullish() }).nullish(),
  competition: z.looseObject({ code: z.string().nullish(), name: z.string() }),
  homeTeam: Team,
  awayTeam: Team,
  score: z.looseObject({
    fullTime: z.looseObject({ home: z.number().nullable(), away: z.number().nullable() }),
  }),
});
type Match = z.infer<typeof Match>;
// Cup draws list matches whose teams are not known yet. Skip those rows instead of failing.
const parseMatches = (data: unknown): Match[] =>
  z
    .looseObject({ matches: z.array(z.unknown()).default([]) })
    .parse(data)
    .matches.flatMap((m) => {
      const r = Match.safeParse(m);
      return r.success ? [r.data] : [];
    });

const STATUS: Record<string, FixtureStatus> = {
  SCHEDULED: "upcoming",
  TIMED: "upcoming",
  IN_PLAY: "live",
  PAUSED: "live",
  LIVE: "live",
  FINISHED: "finished",
  AWARDED: "finished",
  POSTPONED: "postponed",
  SUSPENDED: "postponed",
  CANCELLED: "cancelled",
};

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const DAY = 86_400_000;

export class FootballData implements FixtureProvider {
  readonly id = "football-data" as const;
  readonly label = "football-data.org";
  private readonly windows = new Map<string, { at: number; matches: Promise<Match[]> }>();

  constructor(private readonly config: Config) {}

  get enabled(): boolean {
    return Boolean(this.config.FOOTBALL_DATA_KEY);
  }

  private async get(path: string, signal?: AbortSignal): Promise<unknown> {
    const { data } = await fetchJson(`${this.config.FOOTBALL_DATA_BASE_URL}${path}`, {
      provider: this.label,
      headers: { "X-Auth-Token": this.config.FOOTBALL_DATA_KEY! },
      signal,
      timeoutMs: 20_000,
      retries: 2,
      baseDelayMs: this.config.RETRY_BASE_DELAY_MS,
    });
    return data;
  }

  /** The free plan allows few requests a minute, so one date window serves the whole queue. */
  private window(from: string, to: string): Promise<Match[]> {
    const key = `${from}:${to}`;
    const hit = this.windows.get(key);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.matches;
    const matches = this.get(`/v4/matches?dateFrom=${from}&dateTo=${to}`).then(parseMatches);
    this.windows.set(key, { at: Date.now(), matches });
    matches.catch(() => this.windows.delete(key));
    return matches;
  }

  async findFixture(q: FixtureQuery): Promise<ProviderFixture | null> {
    const centre = q.date ? Date.parse(`${q.date}T12:00:00Z`) : null;
    const matches = centre
      ? await this.window(iso(centre - DAY), iso(centre + DAY))
      : await this.window(iso(q.now.getTime() - DAY), iso(q.now.getTime() + 8 * DAY));
    const hit =
      matchFixture(q.home, q.away, matches, (m) => ({ home: m.homeTeam.name, away: m.awayTeam.name })) ??
      matchFixture(q.home, q.away, matches, (m) => ({
        home: m.homeTeam.shortName ?? m.homeTeam.name,
        away: m.awayTeam.shortName ?? m.awayTeam.name,
      }));
    if (!hit) return null;
    const m = hit.item;
    return {
      home: m.homeTeam.name,
      away: m.awayTeam.name,
      swapped: hit.swapped,
      competition: m.competition.name,
      country: m.area?.name ?? null,
      kickoffUtc: new Date(m.utcDate).toISOString(),
      venue: m.venue ?? null,
      status: STATUS[m.status] ?? "unknown",
      refs: {
        matchId: m.id,
        homeId: m.homeTeam.id,
        awayId: m.awayTeam.id,
        ...(m.competition.code ? { competition: m.competition.code } : {}),
      },
    };
  }

  async gather(
    f: { home: string; away: string; kickoffUtc: string | null; refs: Record<string, string | number> },
    signal?: AbortSignal,
  ): Promise<ProviderBundle> {
    const gaps: string[] = [];
    const before = f.kickoffUtc ? new Date(f.kickoffUtc) : new Date();
    const finished = (data: unknown, max: number): ResultRow[] =>
      parseMatches(data)
        .filter((m) => m.status === "FINISHED" && new Date(m.utcDate) < before)
        .sort((a, b) => b.utcDate.localeCompare(a.utcDate))
        .slice(0, max)
        .map((m) => ({
          date: m.utcDate.slice(0, 10),
          home: m.homeTeam.name,
          away: m.awayTeam.name,
          homeGoals: m.score.fullTime.home ?? 0,
          awayGoals: m.score.fullTime.away ?? 0,
        }));
    const range = `dateFrom=${iso(before.getTime() - 120 * DAY)}&dateTo=${iso(before.getTime())}`;
    const team = (id: string | number) =>
      this.get(`/v4/teams/${id}/matches?status=FINISHED&${range}`, signal).then((d) => finished(d, 10));

    const [home, away, h2h, table] = await Promise.all([
      attempt(gaps, `${f.home} results`, signal, () => team(f.refs.homeId!)),
      attempt(gaps, `${f.away} results`, signal, () => team(f.refs.awayId!)),
      attempt(gaps, "Head-to-head", signal, () =>
        this.get(`/v4/matches/${f.refs.matchId}/head2head?limit=6`, signal).then((d) => finished(d, 6)),
      ),
      f.refs.competition
        ? attempt(gaps, "League table", signal, () =>
            this.get(`/v4/competitions/${f.refs.competition}/standings`, signal),
          )
        : undefined,
    ]);

    const bundle: ProviderBundle = {
      source: {
        id: "FD",
        title: "football-data.org",
        url: "https://www.football-data.org/",
        via: "football-data",
      },
      gaps,
    };
    if (home?.length) bundle.homeResults = home;
    if (away?.length) bundle.awayResults = away;
    if (h2h?.length) bundle.h2h = h2h;
    if (table) {
      const Standings = z.looseObject({
        standings: z.array(
          z.looseObject({
            type: z.string(),
            table: z.array(
              z.looseObject({
                position: z.number(),
                team: Team,
                playedGames: z.number(),
                points: z.number(),
              }),
            ),
          }),
        ),
      });
      const parsed = Standings.safeParse(table);
      const totals = parsed.success ? parsed.data.standings.filter((s) => s.type === "TOTAL") : [];
      const group = totals.find((s) => s.table.some((r) => r.team.id === f.refs.homeId))?.table ?? [];
      const pick = (id: unknown) => {
        const r = group.find((x) => x.team.id === id);
        return r
          ? { rank: r.position, points: r.points, played: r.playedGames, teams: group.length }
          : null;
      };
      if (group.length) {
        bundle.standings = {
          home: pick(f.refs.homeId),
          away: pick(f.refs.awayId),
          ranks: Object.fromEntries(group.map((r) => [r.team.name, r.position])),
        };
      }
    }
    return bundle;
  }
}
