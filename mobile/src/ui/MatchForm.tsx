import { useState } from "react";
import { View } from "react-native";
import { shortDay } from "../lib/format";
import { toDay } from "../lib/parseMatches";
import type { QueueItem } from "../types";
import { MarketPicker } from "./MarketPicker";
import { Chip, Field, T } from "./kit";
import { space } from "./theme";

export type Draft = Omit<QueueItem, "id">;

export const blankDraft = (): Draft => ({ home: "", away: "", league: undefined, date: undefined, market: { kind: "auto" }, unsure: false });

/** Null when the draft is ready to save. */
export function draftProblem(d: Draft): string | null {
  if (d.home.trim().length < 2) return "Enter the home team.";
  if (d.away.trim().length < 2) return "Enter the away team.";
  if (d.home.trim().toLowerCase() === d.away.trim().toLowerCase()) return "Home and away are the same team.";
  if (d.date && !isDay(d.date)) return "Write the date as YYYY-MM-DD, or clear it.";
  return null;
}

function isDay(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return Boolean(m) && toDay(new Date(+m![1]!, +m![2]! - 1, +m![3]!)) === s;
}

export const cleanDraft = (d: Draft): Draft => ({
  ...d,
  home: d.home.trim().replace(/\s+/g, " "),
  away: d.away.trim().replace(/\s+/g, " "),
  league: d.league?.trim() || undefined,
  date: d.date?.trim() || undefined,
  unsure: false,
});

const inDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return toDay(d);
};

export function MatchForm({ draft, onChange, showErrors }: { draft: Draft; onChange: (d: Draft) => void; showErrors: boolean }) {
  const [custom, setCustom] = useState(false);
  const days: [string | undefined, string][] = [
    [undefined, "Next meeting"],
    [inDays(0), "Today"],
    [inDays(1), "Tomorrow"],
    ...[2, 3, 4, 5].map((n): [string, string] => [inDays(n), shortDay(inDays(n))]),
  ];
  const listed = days.some(([d]) => d === draft.date);
  const typing = custom || !listed;
  return (
    <View style={{ gap: space.l }}>
      <Field
        label="Home team"
        value={draft.home}
        onChangeText={(home) => onChange({ ...draft, home })}
        autoCapitalize="words"
        autoCorrect={false}
        maxLength={80}
        error={showErrors && draft.home.trim().length < 2 ? "Enter the home team." : null}
      />
      <Field
        label="Away team"
        value={draft.away}
        onChangeText={(away) => onChange({ ...draft, away })}
        autoCapitalize="words"
        autoCorrect={false}
        maxLength={80}
        error={showErrors && draft.away.trim().length < 2 ? "Enter the away team." : null}
      />
      <Field
        label="League or competition (optional)"
        value={draft.league ?? ""}
        onChangeText={(league) => onChange({ ...draft, league })}
        autoCapitalize="words"
        maxLength={80}
        hint="Helps when two clubs share a name."
      />
      <View style={{ gap: space.xs }}>
        <T v="small">Match date (optional)</T>
        <View accessibilityRole="radiogroup" accessibilityLabel="Match date" style={{ flexDirection: "row", flexWrap: "wrap", gap: space.s }}>
          {days.map(([d, label]) => (
            <Chip
              key={label}
              label={label}
              on={!typing && draft.date === d}
              onPress={() => {
                setCustom(false);
                onChange({ ...draft, date: d });
              }}
            />
          ))}
          <Chip label="Other date" on={typing} onPress={() => setCustom(true)} />
        </View>
      </View>
      {typing ? (
        <Field
          label="Date"
          value={draft.date ?? ""}
          onChangeText={(date) => onChange({ ...draft, date: date || undefined })}
          placeholder="YYYY-MM-DD"
          keyboardType="numbers-and-punctuation"
          maxLength={10}
          error={draft.date && draft.date.length === 10 && !isDay(draft.date) ? "That date does not exist." : null}
        />
      ) : null}
      <MarketPicker value={draft.market} onChange={(market) => onChange({ ...draft, market })} home={draft.home} away={draft.away} />
    </View>
  );
}
