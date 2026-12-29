import type { FixtureStatus, Source } from "../domain/types.js";

export interface FixtureQuery {
  home: string;
  away: string;
  league?: string | undefined;
  /** YYYY-MM-DD in the user's time zone */
  date?: string | undefined;
  now: Date;
  historicalMode: boolean;
}

export interface ProviderFixture {
  home: string;
  away: string;
  swapped: boolean;
  competition: string | null;
  country: string | null;
  kickoffUtc: string;
  venue: string | null;
  status: FixtureStatus;
  refs: Record<string, string | number>;
}

export interface ResultRow {
  date: string;
  home: string;
  away: string;
  homeGoals: number;
  awayGoals: number;
}

export interface Absence {
  player: string;
  reason: string;
  status: "out" | "suspended" | "international_duty" | "doubtful" | "returning";
  role: "goalkeeper" | "defender" | "midfielder" | "playmaker" | "striker" | "unknown";
  highImpact: boolean;
  sourceIds: string[];
}

export interface TeamSheet {
  players: string[];
  formation: string | null;
}

export interface TeamStanding {
  rank: number;
  points: number;
  played: number;
  teams: number;
}

export interface BookPrices {
  book: string;
  sharp: boolean;
  /** Decimal prices keyed by market code, for example W1, X, W2, O2.5, BTTS-Y */
  prices: Record<string, number>;
}

/** Everything a structured provider managed to return. Absent keys were unavailable. */
export interface ProviderBundle {
  source: Source;
  homeResults?: ResultRow[];
  awayResults?: ResultRow[];
  h2h?: ResultRow[];
  /** Null inside a side means the provider covers the match and lists nobody */
  absences?: { home: Absence[]; away: Absence[] };
  lineups?: { home: TeamSheet; away: TeamSheet };
  standings?: { home: TeamStanding | null; away: TeamStanding | null; ranks: Record<string, number> };
  referee?: string;
  venue?: string;
  matchStats?: { home: MatchAverages | null; away: MatchAverages | null };
  books?: BookPrices[];
  /** What could not be fetched, in words the app can show */
  gaps: string[];
}

export interface MatchAverages {
  games: number;
  xgFor: number | null;
  xgAgainst: number | null;
  shotsOnTarget: number | null;
}

export interface FixtureProvider {
  readonly id: "api-football" | "football-data" | "odds-api";
  readonly label: string;
  readonly enabled: boolean;
  findFixture(q: FixtureQuery, signal?: AbortSignal): Promise<ProviderFixture | null>;
  /** Never rejects for missing data: problems are listed in `gaps`. */
  gather(
    f: { home: string; away: string; kickoffUtc: string | null; refs: Record<string, string | number> },
    signal?: AbortSignal,
  ): Promise<ProviderBundle>;
}

/** Runs one provider call and turns a failure into a gap instead of an exception. */
export async function attempt<T>(
  gaps: string[],
  what: string,
  signal: AbortSignal | undefined,
  task: () => Promise<T>,
): Promise<T | undefined> {
  try {
    return await task();
  } catch (e) {
    if (signal?.aborted) throw e;
    const reason = e instanceof Error ? e.message.replace(/^[^:]+: /, "") : "failed";
    gaps.push(`${what} (${reason.slice(0, 120)})`);
    return undefined;
  }
}
