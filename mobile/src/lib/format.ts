import type { Fixture, MatchReport } from "../types";

export const percent = (p: number) => `${Math.round(p * 100)}%`;

const date = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleDateString(undefined, o);

/** Kickoff in the phone's own time zone. */
export function kickoff(f: Pick<Fixture, "kickoffUtc" | "kickoffTimeKnown">, now = new Date()): string {
  if (!f.kickoffUtc) return "Kickoff not verified";
  if (!f.kickoffTimeKnown) {
    // Only the calendar date is known. Reading it as UTC stops it slipping to the day before.
    const d = date(new Date(f.kickoffUtc), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
    return `${d}, time not verified`;
  }
  const d = new Date(f.kickoffUtc);
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((midnight(d) - midnight(now)) / 86_400_000);
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Tomorrow, ${time}`;
  return `${date(d, { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}

export function when(iso: string): string {
  const d = new Date(iso);
  return `${date(d, { day: "numeric", month: "short" })}, ${d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`;
}

export const shortDay = (day: string) =>
  date(new Date(`${day}T00:00:00Z`), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** Plain-text summary for the share sheet. */
export function shareText(top: MatchReport[]): string {
  const lines = top.map((m, i) => {
    const p = m.pick!;
    return `${i + 1}. ${m.fixture!.home} v ${m.fixture!.away}\n   ${p.label}, ${percent(p.probability)} (score ${m.score!.total})\n   ${kickoff(m.fixture!)}`;
  });
  return `EdgePick 3 top picks\n\n${lines.join("\n")}\n\nModel estimates, not certainties.`;
}
