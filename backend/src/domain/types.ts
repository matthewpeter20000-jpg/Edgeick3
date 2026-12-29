import { z } from "zod";
import { MarketSchema, type Market } from "./markets.js";

/* ---------- Requests ---------- */

const name = z
  .string()
  .transform((s) => s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim())
  .pipe(z.string().min(2).max(80));

export const MatchInputSchema = z.object({
  id: z.string().min(1).max(64),
  home: name,
  away: name,
  league: name.optional(),
  /** Calendar date in the user's time zone, YYYY-MM-DD */
  date: z.iso.date().optional(),
  market: MarketSchema.default({ kind: "auto" }),
});
export type MatchInput = z.infer<typeof MatchInputSchema>;

const timeZone = z.string().max(64).refine((tz) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, "Unknown time zone");

export const RunOptionsSchema = z.object({
  timeZone: timeZone.default("UTC"),
  /** Analyse matches that have already kicked off or finished */
  historicalMode: z.boolean().default(false),
  allowSameMatchPicks: z.boolean().default(false),
  /** Ignore cached research */
  forceRefresh: z.boolean().default(false),
  /** Auto-suggest skips markets priced shorter than this by the model */
  minFairOdds: z.number().min(1.01).max(3).default(1.18),
});
export type RunOptions = z.infer<typeof RunOptionsSchema>;

export const CreateRunSchema = z.object({
  sport: z.string().max(32).default("football"),
  matches: z
    .array(MatchInputSchema)
    .min(1, "Add at least one match")
    .max(25, "A run can hold up to 25 matches")
    .refine((m) => new Set(m.map((x) => x.id)).size === m.length, "Match ids must be unique"),
  options: RunOptionsSchema.prefault({}),
});
export type CreateRunInput = z.infer<typeof CreateRunSchema>;

/* ---------- Results ---------- */

export type Provenance = "web" | "api-football" | "football-data" | "odds-api";

export interface Source {
  id: string;
  title: string;
  url: string;
  via: Provenance;
}

export type FixtureStatus =
  | "upcoming"
  | "live"
  | "finished"
  | "postponed"
  | "cancelled"
  | "unknown";

export interface Fixture {
  key: string;
  home: string;
  away: string;
  competition: string | null;
  country: string | null;
  /** ISO timestamp in UTC. The app converts it to the device's time zone. */
  kickoffUtc: string | null;
  /** False when only the calendar date is known */
  kickoffTimeKnown: boolean;
  venue: string | null;
  status: FixtureStatus;
  verifiedBy: Provenance;
  sourceIds: string[];
  /** Ids needed for follow-up calls to structured providers. Never shown. */
  refs: Record<string, Record<string, string | number>>;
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
  /** Chance the pick wins outright, 0-0.99 */
  probability: number;
  /** Chance the stake is returned (whole-number lines) */
  pushProbability: number;
  fairOdds: number;
  bookOdds: number | null;
  marketProbability: number | null;
  /** probability x bookOdds - 1, when a price is known */
  edge: number | null;
}

export type ConfidenceLevel = "High" | "Medium" | "Low";

export interface ScorePart {
  id: "probability" | "stability" | "clarity" | "data" | "market";
  label: string;
  value: number;
  weight: number;
  note: string;
}
export interface Penalty {
  label: string;
  points: number;
}
export interface Score {
  total: number;
  parts: ScorePart[];
  penalties: Penalty[];
}

export type TrapType =
  | "rotation"
  | "fatigue"
  | "derby"
  | "inflated_favourite"
  | "thin_data"
  | "lineup_uncertainty"
  | "market_move"
  | "conditions"
  | "other";

export interface DevilsAdvocate {
  howItLoses: string;
  traps: { type: TrapType; note: string }[];
  fragility: number;
  verdict: "hold" | "downgrade" | "avoid";
  pointsDeducted: number;
}

export type Tier = 1 | 2 | 3 | 4 | 5;

export interface Reason {
  text: string;
  sourceIds: string[];
}

export interface MatchReport {
  id: string;
  input: MatchInput;
  status: "ranked" | "skipped" | "failed";
  /** Why the match was skipped or failed */
  reason: string | null;
  fixture: Fixture | null;
  pick: Pick | null;
  alternatives: Pick[];
  expectedGoals: { home: number; away: number; basis: string[] } | null;
  /** Probability of each scoreline 0-5 by 0-5, [home][away] */
  scoreGrid: number[][] | null;
  /** 1 where the scoreline wins the pick, 0.5 push, 0 loses. Same shape as scoreGrid. */
  winGrid: number[][] | null;
  score: Score | null;
  confidence: { level: ConfidenceLevel; score: number; missing: string[]; notes: string[] } | null;
  dossier: DossierSection[];
  reasons: Reason[];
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
  /** Match ids, best first. Fewer than three when the queue cannot support three picks. */
  topPicks: string[];
  notes: string[];
  matches: MatchReport[];
}

export const TIER_LABELS: Record<Tier, string> = {
  1: "High Conviction",
  2: "Solid",
  3: "Moderate",
  4: "Risky / High Variance",
  5: "Avoid",
};
