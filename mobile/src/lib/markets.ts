import type { Market, Side } from "../types";

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/** Full wording, with team names when they are known. */
export function describeMarket(m: Market, home = "Home", away = "Away"): string {
  const team = (s: Side) => (s === "home" ? home : away) || (s === "home" ? "Home" : "Away");
  switch (m.kind) {
    case "auto":
      return "Auto-suggest best market";
    case "result":
      return m.pick === "draw" ? "Draw" : `${team(m.pick)} to win`;
    case "double_chance":
      return m.pick === "1X"
        ? `${team("home")} or draw`
        : m.pick === "X2"
          ? `${team("away")} or draw`
          : "Either team to win";
    case "total":
      return `${m.side === "over" ? "Over" : "Under"} ${m.line} goals`;
    case "btts":
      return m.pick === "yes" ? "Both teams to score" : "Both teams not to score";
    case "team_total":
      return `${team(m.team)} ${m.side} ${m.line} goals`;
    case "handicap":
      return `${team(m.team)} ${signed(m.line)}`;
  }
}

/** Short form for tight spaces. */
export function marketCode(m: Market): string {
  switch (m.kind) {
    case "auto":
      return "Auto";
    case "result":
      return m.pick === "home" ? "W1" : m.pick === "away" ? "W2" : "Draw";
    case "double_chance":
      return m.pick;
    case "total":
      return `${m.side === "over" ? "Over" : "Under"} ${m.line}`;
    case "btts":
      return `BTTS ${m.pick === "yes" ? "Yes" : "No"}`;
    case "team_total":
      return `${m.team === "home" ? "Home" : "Away"} ${m.side} ${m.line}`;
    case "handicap":
      return `${m.team === "home" ? "Home" : "Away"} ${signed(m.line)}`;
  }
}
