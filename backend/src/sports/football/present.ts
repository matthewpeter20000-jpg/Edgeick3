import type { Cell, DossierRow, DossierSection } from "../../domain/types.js";
import type { OddsSnapshot } from "../../model/oddsHistory.js";
import type { Absence } from "../../providers/types.js";
import type { Fact, FootballEvidence, Metric, TeamEvidence, TeamTopic } from "./evidence.js";
import type { MarketView } from "./market.js";

const NOT_VERIFIED: Cell = { text: "Not verified", verified: false, sourceIds: [] };

const cell = <T>(f: Fact<T> | undefined | null, show: (v: T) => string = String): Cell =>
  f ? { text: show(f.value), verified: true, sourceIds: f.sourceIds } : NOT_VERIFIED;

const STATUS: Record<Absence["status"], string> = {
  out: "out",
  suspended: "suspended",
  international_duty: "on international duty",
  doubtful: "doubtful",
  returning: "back in contention",
};

function absences(t: TeamEvidence): Cell {
  if (!t.absences.length) {
    return t.absencesChecked
      ? { text: "None reported", verified: true, sourceIds: t.topics.squad_news?.sourceIds ?? [] }
      : NOT_VERIFIED;
  }
  const order = [...t.absences].sort((a, b) => Number(b.highImpact) - Number(a.highImpact));
  return {
    text: order
      .map((a) => {
        const role = a.role === "unknown" ? "" : ` (${a.role})`;
        return `${a.player}${role}: ${STATUS[a.status]}, ${a.reason}${a.highImpact ? ". High impact" : ""}`;
      })
      .join("\n"),
    verified: true,
    sourceIds: [...new Set(order.flatMap((a) => a.sourceIds))].slice(0, 6),
  };
}

const pc = (v: number) => `${Math.round(v * 100)}%`;

/** The research as labelled rows. The app renders these without knowing the sport. */
export function present(
  e: FootballEvidence,
  market: MarketView | null,
  earlier: OddsSnapshot | null,
): DossierSection[] {
  const topic = (label: string, k: TeamTopic): DossierRow => ({
    label,
    home: cell(e.home.topics[k]),
    away: cell(e.away.topics[k]),
  });
  const metric = (label: string, k: Metric, suffix = ""): DossierRow => ({
    label,
    home: cell(e.home.metrics[k], (v) => `${v}${suffix}`),
    away: cell(e.away.metrics[k], (v) => `${v}${suffix}`),
  });
  const lineup = (t: TeamEvidence): Cell =>
    t.lineup
      ? {
          text: `${t.lineup.confirmed ? "Confirmed" : "Predicted"}${t.lineup.formation ? ` ${t.lineup.formation}` : ""}: ${t.lineup.players.join(", ")}`,
          verified: true,
          sourceIds: t.lineup.sourceIds,
        }
      : NOT_VERIFIED;

  const bookIds = e.booksSource ? [e.booksSource] : [];
  const priced = (codes: string[], from: Record<string, number>, show: (v: number) => string): Cell =>
    codes.every((c) => from[c] != null)
      ? { text: codes.map((c) => show(from[c]!)).join(" / "), verified: true, sourceIds: bookIds }
      : NOT_VERIFIED;
  const m = market;
  const result = ["W1", "X", "W2"];
  let movement = cell(e.match.line_movement);
  if (earlier && m && result.every((c) => earlier.probabilities[c] != null && m.consensus[c] != null)) {
    movement = {
      text: `Home / draw / away moved from ${result.map((c) => pc(earlier.probabilities[c]!)).join(" / ")} to ${result.map((c) => pc(m.consensus[c]!)).join(" / ")} since ${earlier.at.slice(0, 16).replace("T", " ")} UTC`,
      verified: true,
      sourceIds: bookIds,
    };
  }

  return [
    {
      id: "form",
      title: "Form and venue splits",
      rows: [
        topic("Last 5", "last5"),
        topic("Last 10", "last10"),
        topic("At this venue type", "venue_form"),
        topic("Opponent strength", "opponent_strength"),
        topic("League position", "league_position"),
      ],
    },
    {
      id: "metrics",
      title: "Attack and defence",
      rows: [
        metric("Goals scored per match", "goals_for"),
        metric("Goals conceded per match", "goals_against"),
        metric("Scored, home or away only", "venue_goals_for"),
        metric("Conceded, home or away only", "venue_goals_against"),
        metric("Clean sheets", "clean_sheet_pct", "%"),
        metric("Both teams scored", "btts_pct", "%"),
        metric("Over 2.5 goals", "over25_pct", "%"),
        metric("xG per match", "xg_for"),
        metric("xGA per match", "xg_against"),
        metric("Shots on target per match", "shots_on_target"),
        metric("Big chances created", "big_chances_created"),
        metric("Big chances conceded", "big_chances_conceded"),
      ],
    },
    {
      id: "h2h",
      title: "Head-to-head and matchup",
      rows: [
        {
          label: "Recent meetings",
          both: e.meetings.length
            ? {
                text: e.meetings.map((x) => `${x.date}: ${x.home} ${x.homeGoals}-${x.awayGoals} ${x.away}`).join("\n"),
                verified: true,
                sourceIds: [...new Set(e.meetings.flatMap((x) => x.sourceIds))].slice(0, 4),
              }
            : cell(e.match.h2h),
        },
        ...(e.meetings.length && e.match.h2h ? [{ label: "Pattern", both: cell(e.match.h2h) }] : []),
        { label: "Styles", both: cell(e.match.tactical) },
        { label: "Set pieces", both: cell(e.match.set_pieces) },
      ],
    },
    {
      id: "squad",
      title: "Squad news and lineups",
      rows: [
        { label: "Absences and doubts", home: absences(e.home), away: absences(e.away) },
        topic("Team news", "squad_news"),
        { label: "Starting eleven", home: lineup(e.home), away: lineup(e.away) },
      ],
    },
    {
      id: "context",
      title: "Fatigue, stakes and conditions",
      rows: [
        {
          label: "Days since last match",
          home: cell<number | string>(e.home.restDays ?? e.home.topics.rest),
          away: cell<number | string>(e.away.restDays ?? e.away.topics.rest),
        },
        topic("Fixture congestion", "congestion"),
        topic("Rotation", "rotation"),
        topic("What is at stake", "motivation"),
        topic("Manager change", "manager"),
        { label: "Derby or rivalry", both: cell(e.match.derby) },
        { label: "Weather", both: cell(e.match.weather) },
        { label: "Pitch", both: cell(e.match.pitch) },
        { label: "Referee", both: cell(e.match.referee) },
      ],
    },
    {
      id: "market",
      title: "Odds and market signals",
      rows: [
        {
          label: `Median odds, home / draw / away${m ? ` (${m.books} ${m.books === 1 ? "book" : "books"})` : ""}`,
          both: priced(result, m?.prices ?? {}, (v) => v.toFixed(2)),
        },
        { label: "Chance without the margin", both: priced(result, m?.consensus ?? {}, pc) },
        { label: "Sharp books", both: priced(result, m?.sharp ?? {}, pc) },
        { label: "Other books", both: priced(result, m?.soft ?? {}, pc) },
        { label: "Over / under 2.5 without the margin", both: priced(["O2.5", "U2.5"], m?.consensus ?? {}, pc) },
        { label: "Line movement", both: movement },
      ],
    },
  ];
}

/** The same rows as plain text for the analyst and the devil's advocate. */
export function digestOf(sections: DossierSection[], home: string, away: string): string {
  const show = (c: Cell) =>
    `${c.text.replace(/\n/g, "; ")}${c.sourceIds.length ? ` [${c.sourceIds.join("][")}]` : ""}`;
  return sections
    .map((s) => {
      const rows = s.rows.map((r) =>
        r.both
          ? `- ${r.label}: ${show(r.both)}`
          : `- ${r.label}: ${home}: ${show(r.home!)} | ${away}: ${show(r.away!)}`,
      );
      return `${s.title}\n${rows.join("\n")}`;
    })
    .join("\n\n");
}
