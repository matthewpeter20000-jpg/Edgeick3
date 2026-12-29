import { ScrollView, View } from "react-native";
import type { Market, Side } from "../types";
import { Chip, T } from "./kit";
import { space } from "./theme";

type Kind = Market["kind"];

const KINDS: [Kind, string][] = [
  ["auto", "Auto-suggest"],
  ["result", "Result"],
  ["double_chance", "Double chance"],
  ["total", "Goals"],
  ["btts", "Both to score"],
  ["team_total", "Team goals"],
  ["handicap", "Handicap"],
];

const START: Record<Kind, Market> = {
  auto: { kind: "auto" },
  result: { kind: "result", pick: "home" },
  double_chance: { kind: "double_chance", pick: "1X" },
  total: { kind: "total", side: "over", line: 2.5 },
  btts: { kind: "btts", pick: "yes" },
  team_total: { kind: "team_total", team: "home", side: "over", line: 0.5 },
  handicap: { kind: "handicap", team: "home", line: -1.5 },
};

const HANDICAPS = [-2.5, -2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 2.5];

function Row<V extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: [V, string][];
  value: V;
  onChange: (v: V) => void;
}) {
  // Keep an unusual line from a pasted list visible instead of silently showing nothing selected.
  const all = options.some(([v]) => v === value) ? options : [...options, [value, String(value)] as [V, string]];
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ gap: space.xs }}>
      <T v="small">{label}</T>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.s }} keyboardShouldPersistTaps="handled">
        {all.map(([v, text]) => (
          <Chip key={String(v)} label={text} on={v === value} onPress={() => onChange(v)} />
        ))}
      </ScrollView>
    </View>
  );
}

export function MarketPicker({ value, onChange, home, away }: { value: Market; onChange: (m: Market) => void; home: string; away: string }) {
  const h = home.trim() || "Home";
  const a = away.trim() || "Away";
  const teams: [Side, string][] = [["home", h], ["away", a]];
  const sides: ["over" | "under", string][] = [["over", "Over"], ["under", "Under"]];
  const m = value;
  return (
    <View style={{ gap: space.m }}>
      <View accessibilityRole="radiogroup" accessibilityLabel="Market" style={{ gap: space.xs }}>
        <T v="small">Market</T>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.s }}>
          {KINDS.map(([k, label]) => (
            <Chip key={k} label={label} on={m.kind === k} onPress={() => m.kind !== k && onChange(START[k])} />
          ))}
        </View>
      </View>
      {m.kind === "auto" ? (
        <T v="small">The analysis picks the most probable market that still pays something.</T>
      ) : null}
      {m.kind === "result" ? (
        <Row label="Pick" value={m.pick} onChange={(pick) => onChange({ ...m, pick })} options={[["home", `W1 ${h}`], ["draw", "Draw"], ["away", `W2 ${a}`]]} />
      ) : null}
      {m.kind === "double_chance" ? (
        <Row label="Pick" value={m.pick} onChange={(pick) => onChange({ ...m, pick })} options={[["1X", `1X ${h} or draw`], ["X2", `X2 ${a} or draw`], ["12", "12 No draw"]]} />
      ) : null}
      {m.kind === "btts" ? (
        <Row label="Pick" value={m.pick} onChange={(pick) => onChange({ ...m, pick })} options={[["yes", "Yes"], ["no", "No"]]} />
      ) : null}
      {m.kind === "team_total" || m.kind === "handicap" ? (
        <Row label="Team" value={m.team} onChange={(team) => onChange({ ...m, team })} options={teams} />
      ) : null}
      {m.kind === "total" || m.kind === "team_total" ? (
        <>
          <Row label="Over or under" value={m.side} onChange={(side) => onChange({ ...m, side })} options={sides} />
          <Row
            label="Line"
            value={m.line}
            onChange={(line) => onChange({ ...m, line })}
            options={(m.kind === "total" ? [0.5, 1.5, 2.5, 3.5, 4.5] : [0.5, 1.5, 2.5]).map((n) => [n, String(n)])}
          />
        </>
      ) : null}
      {m.kind === "handicap" ? (
        <Row label="Line" value={m.line} onChange={(line) => onChange({ ...m, line })} options={HANDICAPS.map((n) => [n, n > 0 ? `+${n}` : String(n)])} />
      ) : null}
    </View>
  );
}
