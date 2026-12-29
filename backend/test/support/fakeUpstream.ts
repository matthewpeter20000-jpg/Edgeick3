import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Stand-ins for Gemini and the data providers, shaped like their documented responses.
 * Clubs, players and numbers here are invented. They exist only in tests and are never shipped.
 */
export interface Call {
  method: string;
  url: string;
  body: any;
  headers: IncomingMessage["headers"];
}
export type Handler = (call: Call) => { status?: number; headers?: Record<string, string>; json: unknown } | null;

export interface Fake {
  url: string;
  calls: Call[];
  close: () => Promise<void>;
}

export async function fake(handler: Handler): Promise<Fake> {
  const calls: Call[] = [];
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    const call: Call = {
      method: req.method!,
      url: req.url!,
      body: raw ? JSON.parse(raw) : null,
      headers: req.headers,
    };
    calls.push(call);
    const reply = handler(call) ?? { status: 404, json: { error: { message: "no such route in fake" } } };
    res.writeHead(reply.status ?? 200, { "content-type": "application/json", ...reply.headers });
    res.end(JSON.stringify(reply.json));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls,
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}

/** Build a grounded Interactions API reply. Each line may name the source that backs it. */
export function grounded(lines: { text: string; source?: string }[]): unknown {
  let text = "";
  const annotations: unknown[] = [];
  for (const l of lines) {
    const start = Buffer.byteLength(text);
    text += l.text;
    if (l.source) {
      annotations.push({
        type: "url_citation",
        url: `https://${l.source}/article`,
        title: l.source,
        start_index: start,
        end_index: Buffer.byteLength(text),
      });
    }
    text += "\n";
  }
  return {
    id: "int_test",
    status: "completed",
    steps: [
      { type: "thought", summary: [], signature: "x" },
      { type: "google_search_call", arguments: { queries: ["test query"] } },
      { type: "google_search_result", call_id: "1", result: [{ search_suggestions: "<div></div>" }] },
      { type: "model_output", content: [{ type: "text", text, annotations }] },
    ],
  };
}

export const structured = (value: unknown): unknown => ({
  id: "int_test",
  status: "completed",
  steps: [{ type: "model_output", content: [{ type: "text", text: JSON.stringify(value) }] }],
});

/* ---------- A small invented league ---------- */

export interface FakeMatch {
  home: string;
  away: string;
  /** Hours from now */
  inHours: number;
  odds?: [number, number, number, number, number];
  goals?: { hf: number; ha: number; af: number; aa: number };
  analyst?: [number, number];
  injuries?: { team: "home" | "away"; player: string; role: string }[];
  fragility?: number;
  verdict?: "hold" | "downgrade" | "avoid";
  /** No coverage at all: search finds the fixture and nothing else */
  obscure?: boolean;
  unknown?: boolean;
  derby?: boolean;
  competition?: string;
}

const pick = (matches: FakeMatch[], text: string): FakeMatch | undefined =>
  matches.find((m) => text.includes(m.home) && text.includes(m.away));

export function geminiHandler(matches: FakeMatch[], now: () => Date): Handler {
  return ({ url, body }) => {
    if (!url.startsWith("/v1beta/interactions")) return null;
    const prompt: string =
      typeof body.input === "string" ? body.input : body.input.map((p: any) => p.text ?? "").join("\n");
    const m = pick(matches, prompt);
    const kickoff = m ? new Date(now().getTime() + m.inHours * 3_600_000).toISOString() : "";

    if (body.tools) {
      if (!m || m.unknown) return { json: grounded([{ text: "Not found" }]) };
      if (prompt.includes("Find the football match between")) {
        return {
          json: grounded([
            { text: `- ${m.home} host ${m.away} in the ${m.competition ?? "Test Premier"} on ${kickoff}.`, source: "league.example" },
            { text: "- The match is at Harbour Park.", source: "club.example" },
          ]),
        };
      }
      if (m.obscure) return { json: grounded([{ text: "Not found: any reports on this match" }]) };
      if (prompt.includes("Find the latest team news")) {
        return {
          json: grounded([
            ...(m.injuries ?? []).map((i) => ({
              text: `- ${i.player}, ${i.team === "home" ? m.home : m.away} ${i.role} and regular starter, is out with a hamstring injury.`,
              source: "news.example",
            })),
            { text: `- ${m.home} have had 7 days of rest and report no other problems.`, source: "news.example" },
            { text: `- ${m.away} have had 3 days of rest after a midweek cup tie.`, source: "news.example" },
            { text: `- ${m.home} need points to stay in the title race.`, source: "paper.example" },
            { text: `- ${m.away} are fighting relegation.`, source: "paper.example" },
            ...(m.derby ? [{ text: "- This is a fierce local derby.", source: "paper.example" }] : []),
          ]),
        };
      }
      if (prompt.includes("Find published betting odds")) {
        if (!m.odds) return { json: grounded([{ text: "Not found: odds" }]) };
        const [h, d, a, o, u] = m.odds;
        return {
          json: grounded([
            { text: `- Testbet lists ${m.home} at ${h}, the draw at ${d} and ${m.away} at ${a}.`, source: "odds.example" },
            { text: `- Testbet has over 2.5 goals at ${o} and under 2.5 at ${u}.`, source: "odds.example" },
          ]),
        };
      }
      const g = m.goals ?? { hf: 1.5, ha: 1.2, af: 1.2, aa: 1.5 };
      return {
        json: grounded([
          { text: `- ${m.home} have won 4, drawn 0 and lost 1 of their last 5: W W L W W.`, source: "stats.example" },
          { text: `- ${m.away} are D L L W D in their last 5.`, source: "stats.example" },
          { text: `- ${m.home} score ${g.hf} and concede ${g.ha} goals per match.`, source: "stats.example" },
          { text: `- ${m.away} score ${g.af} and concede ${g.aa} goals per match.`, source: "stats.example" },
          { text: `- In 2025 ${m.home} beat ${m.away} 2-1 at home.`, source: "archive.example" },
          { text: `- ${m.home} press high while ${m.away} sit in a low block.`, source: "blog.example" },
        ]),
      };
    }

    const g = m?.goals ?? { hf: 1.5, ha: 1.2, af: 1.2, aa: 1.5 };
    if (prompt.includes("Extract the one match")) {
      if (!m || m.unknown) {
        return { json: structured({ found: false, home: null, away: null, competition: null, country: null, kickoff: null, venue: null, status: "unknown", sourceIds: [], otherMatches: [] }) };
      }
      return {
        json: structured({
          found: true, home: m.home, away: m.away, competition: m.competition ?? "Test Premier", country: "Testland",
          kickoff, venue: "Harbour Park", status: "upcoming", sourceIds: ["V1", "V2"], otherMatches: [],
        }),
      };
    }
    if (prompt.includes("- metrics: per-match averages")) {
      const o = m!.odds;
      return {
        json: structured(
          m!.obscure
            ? { metrics: [], notes: [], meetings: [], odds: [] }
            : {
                metrics: [
                  { team: "home", metric: "goals_for", value: g.hf, sourceIds: ["S1"] },
                  { team: "home", metric: "goals_against", value: g.ha, sourceIds: ["S1"] },
                  { team: "away", metric: "goals_for", value: g.af, sourceIds: ["S1"] },
                  { team: "away", metric: "goals_against", value: g.aa, sourceIds: ["S1"] },
                  // Never in the notes: an invented figure the server has to catch.
                  { team: "home", metric: "xg_for", value: 2.37, sourceIds: ["S1"] },
                ],
                notes: [
                  { team: "home", topic: "last5", text: "W W L W W", sourceIds: ["S1"] },
                  { team: "away", topic: "last5", text: "D L L W D", sourceIds: ["S1"] },
                  { team: "match", topic: "tactical", text: "High press against a low block", sourceIds: ["S3"] },
                ],
                meetings: [{ date: "2025", home: m!.home, away: m!.away, homeGoals: 2, awayGoals: 1, sourceIds: ["S2"] }],
                odds: o
                  ? (["W1", "X", "W2", "O2.5", "U2.5"] as const).map((outcome, i) => ({
                      outcome, price: o[i], bookmaker: "Testbet", opening: false, sourceIds: ["M1"],
                    }))
                  : [],
              },
        ),
      };
    }
    if (prompt.includes("- absences: one entry per named player")) {
      return {
        json: structured({
          absences: [
            ...(m!.injuries ?? []).map((i) => ({
              team: i.team, player: i.player, reason: "hamstring injury", status: "out", role: i.role,
              regularStarter: true, sourceIds: ["N1"],
            })),
            // Invented player the server has to drop.
            { team: "home", player: "Zed Phantom", reason: "knee", status: "out", role: "striker", regularStarter: true, sourceIds: ["N1"] },
          ],
          squadChecked: { home: !m!.obscure, away: !m!.obscure },
          lineups: [],
          restDays: m!.obscure ? [] : [
            { team: "home", days: 7, sourceIds: ["N1"] },
            { team: "away", days: 3, sourceIds: ["N1"] },
          ],
          rotationRisk: [],
          notes: m!.obscure ? [] : [
            { team: "home", topic: "squad_news", text: "No other problems reported", sourceIds: ["N1"] },
            { team: "away", topic: "squad_news", text: "Midweek cup tie played", sourceIds: ["N1"] },
            { team: "home", topic: "motivation", text: "Still in the title race", sourceIds: ["N2"] },
            { team: "away", topic: "motivation", text: "Fighting relegation", sourceIds: ["N2"] },
            ...(m!.derby ? [{ team: "match", topic: "derby", text: "Fierce local derby", sourceIds: ["N2"] }] : []),
          ],
          isDerby: Boolean(m!.derby),
          conflicts: [],
        }),
      };
    }
    if (prompt.includes("Set the goal expectations")) {
      const [h, a] = m!.analyst ?? [1.5, 1.1];
      return {
        json: structured({
          homeGoals: h, awayGoals: a,
          reasons: [
            { text: `${m!.home} score ${g.hf} goals per match`, sourceIds: ["S1"] },
            { text: "They average 9.99 shots from distance", sourceIds: ["S1"] },
          ],
          risks: ["A red card or an early penalty would change the match."],
        }),
      };
    }
    if (prompt.includes("Pick: ")) {
      return {
        json: structured({
          howItLoses: `${m!.away} defend deep and take one chance on the break.`,
          traps: [{ type: "fatigue", note: "Short rest for one side" }],
          fragility: m!.fragility ?? 25,
          verdict: m!.verdict ?? "hold",
        }),
      };
    }
    if (prompt.includes("List every football match")) {
      return {
        json: structured({
          rows: [
            { home: "Northgate Rovers", away: "Harbour City", league: null, date: null, market: "W1", unclear: false },
            { home: "Eastvale", away: "Quarry Town", league: "Test Premier", date: null, market: "Over 2.5", unclear: true },
          ],
        }),
      };
    }
    return null;
  };
}
