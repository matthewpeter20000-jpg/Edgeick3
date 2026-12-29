/**
 * Shapes shared with the backend (backend/src/domain). The backend's test/contract.ts fails to
 * type-check when the two drift apart.
 */
export type Side = "home" | "away";

export type Market =
  | { kind: "auto" }
  | { kind: "result"; pick: "home" | "draw" | "away" }
  | { kind: "double_chance"; pick: "1X" | "X2" | "12" }
  | { kind: "total"; side: "over" | "under"; line: number }
  | { kind: "btts"; pick: "yes" | "no" }
  | { kind: "team_total"; team: Side; side: "over" | "under"; line: number }
  | { kind: "handicap"; team: Side; line: number };

export interface MatchInput {
  id: string;
  home: string;
  away: string;
  league?: string | undefined;
  date?: string | undefined;
  market: Market;
}

export interface RunOptions {
  timeZone: string;
  historicalMode: boolean;
  allowSameMatchPicks: boolean;
  forceRefresh: boolean;
  minFairOdds: number;
}

export interface Source {
  id: string;
  title: string;
  url: string;
  via: "web" | "api-football" | "football-data" | "odds-api";
}

export interface Fixture {
  key: string;
  home: string;
  away: string;
  competition: string | null;
  country: string | null;
  kickoffUtc: string | null;
  kickoffTimeKnown: boolean;
  venue: string | null;
  status: "upcoming" | "live" | "finished" | "postponed" | "cancelled" | "unknown";
}

export interface Cell {
  text: string;
  verified: boolean;
  sourceIds: string[];
}
export interface DossierRow {
  label: string;
  home?: Cell;
  away?: Cell;
  both?: Cell;
}
export interface DossierSection {
  id: string;
  title: string;
  rows: DossierRow[];
}

export interface Pick {
  market: Market;
  code: string;
  label: string;
  autoSuggested: boolean;
  probability: number;
  pushProbability: number;
  fairOdds: number;
  bookOdds: number | null;
  marketProbability: number | null;
  edge: number | null;
}

export interface Score {
  total: number;
  parts: { id: string; label: string; value: number; weight: number; note: string }[];
  penalties: { label: string; points: number }[];
}

export interface DevilsAdvocate {
  howItLoses: string;
  traps: { type: string; note: string }[];
  fragility: number;
  verdict: "hold" | "downgrade" | "avoid";
  pointsDeducted: number;
}

export type Tier = 1 | 2 | 3 | 4 | 5;

export interface MatchReport {
  id: string;
  input: MatchInput;
  status: "ranked" | "skipped" | "failed";
  reason: string | null;
  fixture: Fixture | null;
  pick: Pick | null;
  alternatives: Pick[];
  expectedGoals: { home: number; away: number; basis: string[] } | null;
  scoreGrid: number[][] | null;
  winGrid: number[][] | null;
  score: Score | null;
  confidence: {
    level: "High" | "Medium" | "Low";
    score: number;
    missing: string[];
    notes: string[];
  } | null;
  dossier: DossierSection[];
  reasons: { text: string; sourceIds: string[] }[];
  risks: string[];
  warnings: string[];
  devilsAdvocate: DevilsAdvocate | null;
  tier: Tier | null;
  rank: 1 | 2 | 3 | null;
  sources: Source[];
  searchQueries: string[];
  researchedAt: string | null;
}

export type MatchStage =
  | "queued"
  | "verifying"
  | "researching"
  | "scoring"
  | "challenging"
  | "done"
  | "skipped"
  | "failed";

export interface RunProgress {
  id: string;
  home: string;
  away: string;
  stage: MatchStage;
  message: string | null;
}

export interface Run {
  id: string;
  sport: string;
  createdAt: string;
  finishedAt: string | null;
  status: "running" | "complete" | "failed" | "cancelled";
  error: string | null;
  options: RunOptions;
  progress: RunProgress[];
  topPicks: string[];
  notes: string[];
  matches: MatchReport[];
}

/* ---------- On the phone only ---------- */

/** A row waiting to be analysed. `unsure` marks rows the reader could not fully make out. */
export interface QueueItem extends MatchInput {
  unsure: boolean;
}

export type Outcome = "won" | "lost" | "push";

export const TIERS: Record<Tier, string> = {
  1: "High Conviction",
  2: "Solid",
  3: "Moderate",
  4: "Risky / High Variance",
  5: "Avoid",
};
