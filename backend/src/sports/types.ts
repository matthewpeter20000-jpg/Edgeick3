import type { Config } from "../config.js";
import type { PricedMarket } from "../domain/markets.js";
import type {
  DevilsAdvocate,
  Fixture,
  MatchInput,
  MatchReport,
  RunOptions,
  Source,
} from "../domain/types.js";
import type { TtlCache } from "../lib/store.js";
import type { GeminiClient } from "../providers/gemini.js";
import type { OddsHistory } from "../model/oddsHistory.js";

export interface SportContext {
  config: Config;
  gemini: GeminiClient;
  cache: TtlCache;
  oddsHistory: OddsHistory;
  now: () => Date;
  signal?: AbortSignal | undefined;
}

export interface Verification {
  /** Null when no source confirms the fixture */
  fixture: Fixture | null;
  /** True when the user had home and away the wrong way round */
  swapped: boolean;
  warnings: string[];
  sources: Source[];
}

/** The parts of a report the sport fills in. Ranking, tiers and jobs are shared by all sports. */
export type Evaluation = Pick<
  MatchReport,
  | "pick"
  | "alternatives"
  | "expectedGoals"
  | "scoreGrid"
  | "winGrid"
  | "score"
  | "confidence"
  | "dossier"
  | "reasons"
  | "risks"
  | "warnings"
  | "sources"
  | "searchQueries"
> & {
  /** Set when the evidence is too thin to put a probability on */
  insufficient: string | null;
  /** Plain-text dossier handed to the devil's advocate */
  digest: string;
};

/**
 * Everything specific to one sport. To add basketball or tennis, implement this interface and
 * register it in sports/registry.ts. The pipeline, caching, ranking and app stay as they are.
 */
export interface SportAdapter<Evidence = unknown> {
  readonly id: string;
  readonly label: string;
  /** Stage A */
  verify(ctx: SportContext, input: MatchInput, options: RunOptions): Promise<Verification>;
  /** Stage B and the grounding checks of stage C */
  research(ctx: SportContext, fixture: Fixture, options: RunOptions): Promise<Evidence>;
  /** Stage D, probability and score */
  evaluate(
    ctx: SportContext,
    fixture: Fixture,
    evidence: Evidence,
    market: PricedMarket | null,
    options: RunOptions,
  ): Promise<Evaluation>;
  /** Stage D, second look at a contender */
  challenge(ctx: SportContext, fixture: Fixture, evaluation: Evaluation): Promise<DevilsAdvocate>;
}
