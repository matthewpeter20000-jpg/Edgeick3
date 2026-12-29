import { z } from "zod";
import type { Fixture, FixtureStatus, MatchInput, RunOptions, Source } from "../../domain/types.js";
import { messageOf } from "../../lib/errors.js";
import { normalise, similarity } from "../../lib/names.js";
import type { FixtureProvider, ProviderFixture } from "../../providers/types.js";
import type { SportContext, Verification } from "../types.js";
import { EXTRACT_SYSTEM, RESEARCH_SYSTEM, fixtureExtractPrompt, fixturePrompt } from "./prompts.js";

const Extracted = z.object({
  found: z.boolean(),
  home: z.string().nullable().describe("Official name of the team playing at home"),
  away: z.string().nullable(),
  competition: z.string().nullable(),
  country: z.string().nullable(),
  kickoff: z.string().nullable(),
  venue: z.string().nullable(),
  status: z.enum(["upcoming", "live", "finished", "postponed", "cancelled", "unknown"]),
  sourceIds: z.array(z.string()),
  otherMatches: z.array(z.string()).describe("Other matches in the notes that could also be meant"),
});

const MATCH_LENGTH_MS = 130 * 60_000;

/** The clock overrules a page that was written before kickoff. */
export function statusAt(
  stated: FixtureStatus,
  kickoffUtc: string | null,
  timeKnown: boolean,
  now: Date,
): FixtureStatus {
  if (!kickoffUtc || stated === "postponed" || stated === "cancelled") return stated;
  const start = Date.parse(kickoffUtc);
  if (!timeKnown) {
    // Only the date is known: call it over once that date has ended everywhere.
    return now.getTime() > start + 36 * 3_600_000 ? "finished" : stated === "finished" ? "finished" : "upcoming";
  }
  if (now.getTime() < start) return "upcoming";
  if (stated === "finished" || now.getTime() > start + MATCH_LENGTH_MS) return "finished";
  return "live";
}

export function fixtureKey(home: string, away: string, kickoffUtc: string | null): string {
  return `${normalise(home)}|${normalise(away)}|${kickoffUtc?.slice(0, 10) ?? "undated"}`;
}

export async function verifyFixture(
  ctx: SportContext,
  providers: FixtureProvider[],
  input: MatchInput,
  options: RunOptions,
): Promise<Verification> {
  const now = ctx.now();
  const warnings: string[] = [];
  const found = new Map<FixtureProvider, ProviderFixture>();

  await Promise.all(
    providers.map(async (p) => {
      try {
        const hit = await p.findFixture(
          {
            home: input.home,
            away: input.away,
            league: input.league,
            date: input.date,
            now,
            historicalMode: options.historicalMode,
          },
          ctx.signal,
        );
        if (hit) found.set(p, hit);
      } catch (e) {
        if (ctx.signal?.aborted) throw e;
        warnings.push(`${p.label} could not be used (${messageOf(e).replace(/^[^:]+: /, "")}).`);
      }
    }),
  );

  // Providers are listed in order of preference. The others must agree on the day.
  const lead = providers.map((p) => [p, found.get(p)] as const).find(([, f]) => f);
  if (lead) {
    const [provider, f] = lead as [FixtureProvider, ProviderFixture];
    const refs: Fixture["refs"] = {};
    for (const [p, other] of found) {
      const sameDay = Math.abs(Date.parse(other.kickoffUtc) - Date.parse(f.kickoffUtc)) < 24 * 3_600_000;
      if (sameDay && other.swapped === f.swapped) refs[p.id] = other.refs;
    }
    const source: Source = {
      id: { "api-football": "AF", "football-data": "FD", "odds-api": "OA" }[provider.id],
      title: provider.label,
      url: {
        "api-football": "https://www.api-football.com/",
        "football-data": "https://www.football-data.org/",
        "odds-api": "https://the-odds-api.com/",
      }[provider.id],
      via: provider.id,
    };
    const fixture: Fixture = {
      key: fixtureKey(f.home, f.away, f.kickoffUtc),
      home: f.home,
      away: f.away,
      competition: f.competition,
      country: f.country,
      kickoffUtc: f.kickoffUtc,
      kickoffTimeKnown: true,
      venue: f.venue,
      status: statusAt(f.status, f.kickoffUtc, true, now),
      verifiedBy: provider.id,
      sourceIds: [source.id],
      refs,
    };
    return { fixture, swapped: f.swapped, warnings, sources: [source] };
  }

  const research = await ctx.gemini.research(
    fixturePrompt(input, options.timeZone, now, options.historicalMode),
    { prefix: "V", system: RESEARCH_SYSTEM, signal: ctx.signal },
  );
  const x = await ctx.gemini.structure(Extracted, fixtureExtractPrompt(input, research.text), {
    system: EXTRACT_SYSTEM,
    signal: ctx.signal,
  });
  const cited = x.sourceIds.filter((id) => research.sources.some((s) => s.id === id));
  // The search has to have cited something, or the "fixture" may be the model's memory.
  const sources = cited.length ? research.sources.filter((s) => cited.includes(s.id)) : research.sources.slice(0, 3);
  if (!x.found || !x.home || !x.away || !sources.length) {
    return { fixture: null, swapped: false, warnings, sources: [] };
  }

  const straight = (similarity(input.home, x.home) + similarity(input.away, x.away)) / 2;
  const crossed = (similarity(input.home, x.away) + similarity(input.away, x.home)) / 2;
  const swapped = crossed > straight;
  if (Math.max(straight, crossed) < 0.4) {
    // Names can differ a lot across languages, so keep it but say so.
    warnings.push(`Matched to ${x.home} v ${x.away}. Check that this is the match you meant.`);
  }

  const timeKnown = /T\d{2}:\d{2}/.test(x.kickoff ?? "") && /(Z|[+-]\d{2}:?\d{2})$/.test(x.kickoff ?? "");
  const parsed = x.kickoff ? Date.parse(timeKnown ? x.kickoff : `${x.kickoff.slice(0, 10)}T00:00:00Z`) : NaN;
  const kickoffUtc = Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  if (!kickoffUtc) warnings.push("Kickoff date could not be confirmed.");
  else if (!timeKnown) warnings.push("Kickoff time could not be confirmed, only the date.");
  if (input.date && kickoffUtc && Math.abs(Date.parse(kickoffUtc) - Date.parse(`${input.date}T12:00:00Z`)) > 60 * 3_600_000) {
    warnings.push(`You entered ${input.date}, but sources date this match ${kickoffUtc.slice(0, 10)}.`);
  }
  if (x.otherMatches.length) {
    warnings.push(`Other matches also fit these names: ${x.otherMatches.slice(0, 2).join("; ")}.`);
  }
  const fixture: Fixture = {
    key: fixtureKey(x.home, x.away, kickoffUtc),
    home: x.home,
    away: x.away,
    competition: x.competition,
    country: x.country,
    kickoffUtc,
    kickoffTimeKnown: timeKnown,
    venue: x.venue,
    status: statusAt(x.status, kickoffUtc, timeKnown, now),
    verifiedBy: "web",
    sourceIds: sources.map((s) => s.id),
    refs: {},
  };
  return { fixture, swapped, warnings, sources };
}
