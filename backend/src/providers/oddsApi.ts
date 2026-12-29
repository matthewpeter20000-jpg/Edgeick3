import { z } from "zod";
import type { Config } from "../config.js";
import { fetchJson } from "../lib/http.js";
import { Limiter } from "../lib/limiter.js";
import { matchFixture } from "../lib/names.js";
import {
  attempt,
  type BookPrices,
  type FixtureProvider,
  type FixtureQuery,
  type ProviderBundle,
  type ProviderFixture,
} from "./types.js";

const Sport = z.looseObject({
  key: z.string(),
  group: z.string(),
  title: z.string(),
  has_outrights: z.boolean().optional(),
});
const Event = z.looseObject({
  id: z.string(),
  sport_key: z.string(),
  commence_time: z.string(),
  home_team: z.string(),
  away_team: z.string(),
});
const EventOdds = Event.extend({
  bookmakers: z.array(
    z.looseObject({
      key: z.string(),
      title: z.string(),
      markets: z.array(
        z.looseObject({
          key: z.string(),
          outcomes: z.array(
            z.looseObject({ name: z.string(), price: z.number(), point: z.number().optional() }),
          ),
        }),
      ),
    }),
  ),
});

/** Low-margin books and exchanges, whose prices react to informed money first. */
const SHARP = new Set(["pinnacle", "betfair_ex_eu", "betfair_ex_uk", "smarkets", "matchbook"]);

type Listed = z.infer<typeof Event> & { title: string };

export class OddsApi implements FixtureProvider {
  readonly id = "odds-api" as const;
  readonly label = "The Odds API";
  private index: { at: number; events: Promise<Listed[]> } | null = null;
  private readonly limiter = new Limiter(3);

  constructor(private readonly config: Config) {}

  get enabled(): boolean {
    return Boolean(this.config.ODDS_API_KEY);
  }

  private async get(path: string, signal?: AbortSignal): Promise<unknown> {
    const { data } = await fetchJson(`${this.config.ODDS_API_BASE_URL}${path}`, {
      provider: this.label,
      // The header keeps the key out of URLs, and so out of logs.
      headers: { "x-api-key": this.config.ODDS_API_KEY! },
      signal,
      timeoutMs: 20_000,
      retries: 2,
      baseDelayMs: this.config.RETRY_BASE_DELAY_MS,
    });
    return data;
  }

  /** Every upcoming football event. The sports and events lists cost no credits. */
  private allEvents(): Promise<Listed[]> {
    if (this.index && Date.now() - this.index.at < 30 * 60_000) return this.index.events;
    const events = (async () => {
      const sports = z
        .array(Sport)
        .parse(await this.get("/v4/sports/"))
        .filter((s) => s.group === "Soccer" && !s.has_outrights);
      const lists = await Promise.all(
        sports.map((s) =>
          this.limiter.run(async () => {
            const rows = await this.get(`/v4/sports/${s.key}/events`).catch(() => []);
            const parsed = z.array(Event).safeParse(rows);
            return parsed.success ? parsed.data.map((e) => ({ ...e, title: s.title })) : [];
          }),
        ),
      );
      return lists.flat();
    })();
    this.index = { at: Date.now(), events };
    events.catch(() => (this.index = null));
    return events;
  }

  async findFixture(q: FixtureQuery): Promise<ProviderFixture | null> {
    let events = await this.allEvents();
    if (q.date) {
      const centre = Date.parse(`${q.date}T12:00:00Z`);
      events = events.filter((e) => Math.abs(Date.parse(e.commence_time) - centre) < 36 * 3_600_000);
    }
    const hit = matchFixture(q.home, q.away, events, (e) => ({ home: e.home_team, away: e.away_team }));
    if (!hit) return null;
    const e = hit.item;
    const kickoff = new Date(e.commence_time);
    return {
      home: e.home_team,
      away: e.away_team,
      swapped: hit.swapped,
      competition: e.title,
      country: null,
      kickoffUtc: kickoff.toISOString(),
      venue: null,
      status: kickoff > q.now ? "upcoming" : "live",
      refs: { sportKey: e.sport_key, eventId: e.id },
    };
  }

  async gather(
    f: { home: string; away: string; kickoffUtc: string | null; refs: Record<string, string | number> },
    signal?: AbortSignal,
  ): Promise<ProviderBundle> {
    const gaps: string[] = [];
    const bundle: ProviderBundle = {
      source: { id: "OA", title: "The Odds API", url: "https://the-odds-api.com/", via: "odds-api" },
      gaps,
    };
    const query = new URLSearchParams({
      regions: this.config.ODDS_API_REGIONS,
      markets: this.config.ODDS_API_MARKETS,
      oddsFormat: "decimal",
    });
    const odds = await attempt(gaps, "Bookmaker odds", signal, () =>
      this.get(`/v4/sports/${f.refs.sportKey}/events/${f.refs.eventId}/odds?${query}`, signal),
    );
    if (odds) {
      const event = EventOdds.parse(odds);
      bundle.books = event.bookmakers
        .map((b): BookPrices => {
          const prices: Record<string, number> = {};
          for (const m of b.markets) {
            for (const o of m.outcomes) {
              let code: string | null = null;
              if (m.key === "h2h") {
                code = o.name === event.home_team ? "W1" : o.name === event.away_team ? "W2" : "X";
              } else if ((m.key === "totals" || m.key === "alternate_totals") && o.point != null) {
                code = `${o.name === "Over" ? "O" : "U"}${o.point}`;
              } else if (m.key === "btts") {
                code = o.name === "Yes" ? "BTTS-Y" : "BTTS-N";
              } else if ((m.key === "spreads" || m.key === "alternate_spreads") && o.point != null) {
                const side = o.name === event.home_team ? 1 : 2;
                code = `H${side}(${o.point > 0 ? `+${o.point}` : o.point})`;
              }
              if (code && o.price > 1) prices[code] = o.price;
            }
          }
          return { book: b.title, sharp: SHARP.has(b.key), prices };
        })
        .filter((b) => Object.keys(b.prices).length > 0);
    }
    return bundle;
  }
}
