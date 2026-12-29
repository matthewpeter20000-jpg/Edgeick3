import { z } from "zod";
import type { Config } from "./config.js";
import { messageOf } from "./lib/errors.js";
import { fetchJson } from "./lib/http.js";
import type { GeminiClient } from "./providers/gemini.js";

export interface Check {
  name: string;
  state: "ok" | "off" | "error";
  detail: string;
}

/** One small live call per configured service, to prove the keys and request formats work. */
export async function runChecks(config: Config, gemini: GeminiClient): Promise<Check[]> {
  const check = async (name: string, enabled: boolean, task: () => Promise<string>): Promise<Check> => {
    if (!enabled) return { name, state: "off", detail: "No key set" };
    try {
      return { name, state: "ok", detail: await task() };
    } catch (e) {
      return { name, state: "error", detail: messageOf(e).slice(0, 240) };
    }
  };
  const get = (provider: string, url: string, headers: Record<string, string>) =>
    fetchJson(url, { provider, headers, timeoutMs: 20_000, retries: 0, baseDelayMs: 500 });

  return Promise.all([
    check("Gemini web search", gemini.enabled, async () => {
      const r = await gemini.research("Which team won the most recent FIFA World Cup? One short line.", {
        prefix: "T",
        system: "Search the web, then answer in one line.",
      });
      if (!r.sources.length) throw new Error("Gemini answered, but without any citations");
      return `${r.sources.length} citations returned`;
    }),
    check("Gemini structured output", gemini.enabled, async () => {
      await gemini.structure(z.object({ ok: z.boolean() }), 'Return {"ok": true}.', {
        system: "Return JSON.",
        thinking: "low",
      });
      return "Valid JSON returned";
    }),
    check("API-Football", Boolean(config.API_FOOTBALL_KEY), async () => {
      const { data } = await get("API-Football", `${config.API_FOOTBALL_BASE_URL}/status`, {
        "x-apisports-key": config.API_FOOTBALL_KEY!,
      });
      const body = z.looseObject({ errors: z.unknown(), response: z.unknown() }).parse(data);
      const errors = body.errors && typeof body.errors === "object" ? Object.values(body.errors) : [];
      if (errors.length) throw new Error(String(errors[0]));
      const r = z
        .looseObject({ requests: z.looseObject({ current: z.number(), limit_day: z.number() }) })
        .safeParse(body.response);
      return r.success ? `${r.data.requests.current} of ${r.data.requests.limit_day} requests used today` : "Key accepted";
    }),
    check("football-data.org", Boolean(config.FOOTBALL_DATA_KEY), async () => {
      const today = new Date().toISOString().slice(0, 10);
      const { data } = await get(
        "football-data.org",
        `${config.FOOTBALL_DATA_BASE_URL}/v4/matches?dateFrom=${today}&dateTo=${today}`,
        { "X-Auth-Token": config.FOOTBALL_DATA_KEY! },
      );
      const n = z.looseObject({ matches: z.array(z.unknown()) }).parse(data).matches.length;
      return `Key accepted, ${n} covered matches today`;
    }),
    check("The Odds API", Boolean(config.ODDS_API_KEY), async () => {
      const { headers } = await get("The Odds API", `${config.ODDS_API_BASE_URL}/v4/sports/`, {
        "x-api-key": config.ODDS_API_KEY!,
      });
      const left = headers.get("x-requests-remaining");
      return left ? `${left} credits left this month` : "Key accepted";
    }),
  ]);
}
