import { z } from "zod";
import type { Config } from "../../config.js";
import type { DevilsAdvocate } from "../../domain/types.js";
import { ApiFootball } from "../../providers/apiFootball.js";
import { FootballData } from "../../providers/footballData.js";
import { OddsApi } from "../../providers/oddsApi.js";
import type { FixtureProvider } from "../../providers/types.js";
import { advocatePoints } from "../../pipeline/scoring.js";
import type { SportAdapter } from "../types.js";
import type { FootballEvidence } from "./evidence.js";
import { evaluateMatch } from "./evaluate.js";
import { ADVOCATE_SYSTEM } from "./prompts.js";
import { researchMatch } from "./research.js";
import { verifyFixture } from "./verify.js";

const Challenge = z.object({
  howItLoses: z.string().describe("The most realistic way this pick loses, in one or two sentences"),
  traps: z
    .array(
      z.object({
        type: z.enum([
          "rotation", "fatigue", "derby", "inflated_favourite", "thin_data",
          "lineup_uncertainty", "market_move", "conditions", "other",
        ]),
        note: z.string(),
      }),
    )
    .max(4),
  fragility: z.number().min(0).max(100),
  verdict: z.enum(["hold", "downgrade", "avoid"]),
});

export function createFootball(config: Config): SportAdapter<FootballEvidence> {
  // In order of preference: the first one that knows the fixture decides its details.
  const providers: FixtureProvider[] = [
    new ApiFootball(config),
    new FootballData(config),
    new OddsApi(config),
  ].filter((p) => p.enabled);

  return {
    id: "football",
    label: "Football",
    verify: (ctx, input, options) => verifyFixture(ctx, providers, input, options),
    research: (ctx, fixture, options) => researchMatch(ctx, providers, fixture, options),
    evaluate: evaluateMatch,
    async challenge(ctx, fixture, ev): Promise<DevilsAdvocate> {
      const p = ev.pick!;
      const prompt = `Match: ${fixture.home} (home) against ${fixture.away} (away).
Pick: ${p.label}. The model gives it ${Math.round(p.probability * 100)}%${p.marketProbability != null ? `, the market ${Math.round(p.marketProbability * 100)}%` : ""}.
Data confidence: ${ev.confidence!.level}. Not verified: ${ev.confidence!.missing.join(", ") || "nothing"}.
Market warnings: ${ev.warnings.join(" ") || "none"}

<fact_sheet>
${ev.digest}
</fact_sheet>`;
      const c = await ctx.cache.getOrCreate(
        ["advocate", 1, ctx.config.GEMINI_REASONING_MODEL, prompt],
        6 * 3_600_000,
        () => ctx.gemini.structure(Challenge, prompt, { system: ADVOCATE_SYSTEM, thinking: "high", signal: ctx.signal }),
      );
      const fragility = Math.round(c.fragility);
      return { ...c, fragility, pointsDeducted: advocatePoints(fragility, c.verdict) };
    },
  };
}
