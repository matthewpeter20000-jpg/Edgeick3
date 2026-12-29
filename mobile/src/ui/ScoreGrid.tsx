import { StyleSheet, View } from "react-native";
import { percent } from "../lib/format";
import { T } from "./kit";
import { color, space } from "./theme";

const mix = (a: string, b: string, t: number) => {
  const p = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
  const c = [1, 3, 5].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t).toString(16).padStart(2, "0"));
  return `#${c.join("")}`;
};

/** Dark or light ink, whichever reads better on the fill. */
const inkOn = (fill: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(fill.slice(i, i + 2), 16)) as [number, number, number];
  return 0.299 * r + 0.587 * g + 0.114 * b > 125 ? color.night : color.floodlight;
};

/**
 * Every scoreline from 0-0 to 5-5. Brighter means likelier, green means the pick wins.
 * It shows at a glance whether a pick rests on many scorelines or only a few.
 */
export function ScoreGrid({
  grid,
  wins,
  home,
  away,
  label,
}: {
  grid: number[][];
  wins: number[][];
  home: string;
  away: string;
  label: string;
}) {
  const max = Math.max(...grid.flat());
  const best = { h: 0, a: 0, p: 0 };
  grid.forEach((row, h) => row.forEach((p, a) => p > best.p && Object.assign(best, { h, a, p })));
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Scoreline grid for ${label}. Most likely score ${home} ${best.h}, ${away} ${best.a}, at ${percent(best.p)}.`}
      style={{ gap: space.xs }}
    >
      <T v="small" numberOfLines={1} style={{ marginLeft: 26 }}>{away} goals</T>
      <View style={s.row}>
        <View style={s.axis} />
        {grid[0]!.map((_, a) => (
          <View key={a} style={s.head}><T v="small">{a}</T></View>
        ))}
      </View>
      {grid.map((row, h) => (
        <View key={h} style={s.row}>
          <View style={s.axis}><T v="small">{h}</T></View>
          {row.map((p, a) => {
            const w = wins[h]![a]!;
            // Square root, so the many small chances stay visible next to the few big ones.
            const heat = Math.sqrt(p / max);
            const hue = w === 1 ? color.turf : w > 0 ? color.yellow : color.mist;
            const fill = mix(color.night, hue, w > 0 ? 0.12 + 0.88 * heat : 0.06 + 0.5 * heat);
            return (
              <View key={a} style={[s.cell, { backgroundColor: fill }]}>
                {p >= 0.03 ? (
                  <T v="small" style={{ fontSize: 12, color: inkOn(fill), fontWeight: "600" }}>
                    {Math.round(p * 100)}
                  </T>
                ) : null}
              </View>
            );
          })}
        </View>
      ))}
      <T v="small" numberOfLines={2} style={{ marginLeft: 26 }}>
        {home} goals run down. Green scorelines win the pick, numbers are % chance.
      </T>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", gap: 3 },
  axis: { width: 23, alignItems: "center", justifyContent: "center" },
  head: { flex: 1, alignItems: "center" },
  cell: { flex: 1, height: 34, borderRadius: 3, alignItems: "center", justifyContent: "center" },
});
