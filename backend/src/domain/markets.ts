import { z } from "zod";

const line = z
  .number()
  .min(-10)
  .max(10)
  .refine((n) => Number.isInteger(n * 4), "Lines move in steps of 0.25");

const goalLine = line.refine((n) => n > 0, "Goal lines must be above 0");

export const MarketSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("auto") }),
  z.object({ kind: z.literal("result"), pick: z.enum(["home", "draw", "away"]) }),
  z.object({ kind: z.literal("double_chance"), pick: z.enum(["1X", "X2", "12"]) }),
  z.object({ kind: z.literal("total"), side: z.enum(["over", "under"]), line: goalLine }),
  z.object({ kind: z.literal("btts"), pick: z.enum(["yes", "no"]) }),
  z.object({
    kind: z.literal("team_total"),
    team: z.enum(["home", "away"]),
    side: z.enum(["over", "under"]),
    line: goalLine,
  }),
  z.object({ kind: z.literal("handicap"), team: z.enum(["home", "away"]), line }),
]);

export type Market = z.infer<typeof MarketSchema>;
export type PricedMarket = Exclude<Market, { kind: "auto" }>;

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

export function marketCode(m: Market): string {
  switch (m.kind) {
    case "auto":
      return "AUTO";
    case "result":
      return m.pick === "home" ? "W1" : m.pick === "away" ? "W2" : "X";
    case "double_chance":
      return m.pick;
    case "total":
      return `${m.side === "over" ? "O" : "U"}${m.line}`;
    case "btts":
      return `BTTS-${m.pick === "yes" ? "Y" : "N"}`;
    case "team_total":
      return `T${m.team === "home" ? 1 : 2}-${m.side === "over" ? "O" : "U"}${m.line}`;
    case "handicap":
      return `H${m.team === "home" ? 1 : 2}(${signed(m.line)})`;
  }
}

export function marketLabel(m: Market, home: string, away: string): string {
  switch (m.kind) {
    case "auto":
      return "Auto-suggest";
    case "result":
      return m.pick === "draw" ? "Draw" : `${m.pick === "home" ? home : away} to win`;
    case "double_chance":
      return m.pick === "1X"
        ? `${home} or draw`
        : m.pick === "X2"
          ? `${away} or draw`
          : `${home} or ${away} to win`;
    case "total":
      return `${m.side === "over" ? "Over" : "Under"} ${m.line} goals`;
    case "btts":
      return m.pick === "yes" ? "Both teams to score" : "Both teams not to score";
    case "team_total":
      return `${m.team === "home" ? home : away} ${m.side} ${m.line} goals`;
    case "handicap":
      return `${m.team === "home" ? home : away} ${signed(m.line)}`;
  }
}

/** Swap home and away. Used when the user listed a fixture the wrong way round. */
export function flipMarket(m: Market): Market {
  const other = (t: "home" | "away") => (t === "home" ? "away" : "home");
  switch (m.kind) {
    case "result":
      return m.pick === "draw" ? m : { ...m, pick: other(m.pick) };
    case "double_chance":
      return m.pick === "12" ? m : { ...m, pick: m.pick === "1X" ? "X2" : "1X" };
    case "team_total":
    case "handicap":
      return { ...m, team: other(m.team) };
    default:
      return m;
  }
}

/** Which team the pick leans on. "both" for totals, BTTS and the draw. */
export function backedSide(m: PricedMarket): "home" | "away" | "both" {
  switch (m.kind) {
    case "result":
      return m.pick === "draw" ? "both" : m.pick;
    case "double_chance":
      return m.pick === "1X" ? "home" : m.pick === "X2" ? "away" : "both";
    case "handicap":
      return m.team;
    case "team_total":
      return m.side === "over" ? m.team : m.team === "home" ? "away" : "home";
    default:
      return "both";
  }
}

/** Whether the pick needs goals, needs few goals, or needs a result. */
export function goalNeed(m: PricedMarket): "goals" | "few_goals" | "result" {
  if (m.kind === "total" || m.kind === "team_total") return m.side === "over" ? "goals" : "few_goals";
  if (m.kind === "btts") return m.pick === "yes" ? "goals" : "few_goals";
  return "result";
}

/** Candidates tried when the user leaves the market on auto. */
export const AUTO_CANDIDATES: PricedMarket[] = [
  { kind: "result", pick: "home" },
  { kind: "result", pick: "away" },
  { kind: "double_chance", pick: "1X" },
  { kind: "double_chance", pick: "X2" },
  { kind: "total", side: "over", line: 1.5 },
  { kind: "total", side: "over", line: 2.5 },
  { kind: "total", side: "under", line: 2.5 },
  { kind: "total", side: "under", line: 3.5 },
  { kind: "btts", pick: "yes" },
  { kind: "btts", pick: "no" },
  { kind: "team_total", team: "home", side: "over", line: 0.5 },
  { kind: "team_total", team: "home", side: "over", line: 1.5 },
  { kind: "team_total", team: "away", side: "over", line: 0.5 },
  { kind: "team_total", team: "away", side: "over", line: 1.5 },
];
