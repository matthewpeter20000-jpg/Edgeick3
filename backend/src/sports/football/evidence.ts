import type { Absence, BookPrices, ResultRow, TeamStanding } from "../../providers/types.js";
import type { Source } from "../../domain/types.js";

export interface Fact<T> {
  value: T;
  sourceIds: string[];
}

export const METRICS = [
  "goals_for", "goals_against", "venue_goals_for", "venue_goals_against",
  "clean_sheet_pct", "btts_pct", "over25_pct",
  "xg_for", "xg_against", "shots_on_target", "big_chances_created", "big_chances_conceded",
] as const;
export type Metric = (typeof METRICS)[number];

export const TEAM_TOPICS = [
  "last5", "last10", "venue_form", "opponent_strength", "league_position",
  "squad_news", "rest", "congestion", "motivation", "manager", "rotation",
] as const;
export type TeamTopic = (typeof TEAM_TOPICS)[number];

export const MATCH_TOPICS = [
  "h2h", "tactical", "set_pieces", "weather", "pitch", "referee", "derby", "line_movement",
] as const;
export type MatchTopic = (typeof MATCH_TOPICS)[number];

export type RiskLevel = "low" | "medium" | "high";

export interface Lineup {
  players: string[];
  formation: string | null;
  confirmed: boolean;
  sourceIds: string[];
}

export interface TeamEvidence {
  metrics: Partial<Record<Metric, Fact<number>>>;
  topics: Partial<Record<TeamTopic, Fact<string>>>;
  results: ResultRow[];
  resultsSource: string | null;
  standing: TeamStanding | null;
  /** Standard deviation of goal difference over recent results */
  volatility: number | null;
  /** Share of points won, weighted by opponent rank, 0-100 */
  adjustedPoints: Fact<number> | null;
  absences: Absence[];
  /** True when a source actually reported on this team's availability */
  absencesChecked: boolean;
  lineup: Lineup | null;
  restDays: Fact<number> | null;
  rotationRisk: Fact<RiskLevel> | null;
}

export interface FootballEvidence {
  home: TeamEvidence;
  away: TeamEvidence;
  match: Partial<Record<MatchTopic, Fact<string>>>;
  meetings: (ResultRow & { sourceIds: string[] })[];
  isDerby: boolean;
  books: BookPrices[];
  booksSource: string | null;
  /** Earlier prices reported by a cited page, decimal, by market code */
  openingOdds: Record<string, Fact<number>>;
  conflicts: string[];
  gaps: string[];
  /** Extracted claims thrown away because no cited passage supports them */
  rejectedClaims: number;
  sources: Source[];
  queries: string[];
  researchedAt: string;
}

export const emptyTeam = (): TeamEvidence => ({
  metrics: {},
  topics: {},
  results: [],
  resultsSource: null,
  standing: null,
  volatility: null,
  adjustedPoints: null,
  absences: [],
  absencesChecked: false,
  lineup: null,
  restDays: null,
  rotationRisk: null,
});
