import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Alert, FlatList, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { deleteRun, listRuns, settledPicks, type RunSummary } from "../../src/data/runs";
import { percent, when } from "../../src/lib/format";
import { trackRecord, type TrackRecord } from "../../src/lib/record";
import type { Outcome } from "../../src/types";
import { IconButton, Notice, T } from "../../src/ui/kit";
import { color, space } from "../../src/ui/theme";

export default function ResultsScreen() {
  const { top } = useSafeAreaInsets();
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [record, setRecord] = useState<TrackRecord | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    try {
      const [r, s] = await Promise.all([listRuns(), settledPicks()]);
      setRuns(r);
      setRecord(trackRecord(s));
      setError(false);
    } catch {
      setError(true);
    }
  }, []);
  useFocusEffect(useCallback(() => void load(), [load]));

  const remove = (r: RunSummary) =>
    Alert.alert("Delete this analysis?", "Its reports and the results you entered are deleted from this phone.", [
      { text: "Keep it", style: "cancel" },
      { text: "Delete analysis", style: "destructive", onPress: () => void deleteRun(r.id).then(load) },
    ]);

  return (
    <FlatList
      data={runs ?? []}
      keyExtractor={(r) => r.id}
      contentContainerStyle={{ paddingTop: top, paddingBottom: space.xl }}
      ListHeaderComponent={
        <View style={s.header}>
          <T v="title" accessibilityRole="header">Results</T>
          {error ? <Notice tone="error">Saved results could not be read from this phone.</Notice> : null}
          {record?.actual != null ? <Record r={record} /> : null}
        </View>
      }
      ListEmptyComponent={
        runs ? (
          <T style={{ paddingHorizontal: space.l }}>
            Finished analyses are kept here. After a match, open its report and mark the pick as won or lost to see how the estimates hold up.
          </T>
        ) : undefined
      }
      renderItem={({ item: r }) => (
        <View style={s.row}>
          <Pressable accessibilityRole="button" onPress={() => router.push(`/run/${r.id}`)} android_ripple={{ color: color.rail }} style={s.main}>
            <T v="small">{when(r.createdAt)}, {r.total} {r.total === 1 ? "match" : "matches"}</T>
            {r.best ? (
              <>
                <T v="heading">{r.best.home} v {r.best.away}</T>
                <T>{r.best.label}, {percent(r.best.probability)}</T>
              </>
            ) : (
              <T v="heading">{{ running: "Still running", cancelled: "Stopped", failed: "Failed", complete: "No strong pick" }[r.status]}</T>
            )}
            {r.picks.some((p) => p.outcome) ? (
              <T v="small">
                {r.picks.map((p) => `#${p.rank} ${p.outcome ? OUTCOME[p.outcome] : "open"}`).join(", ")}
              </T>
            ) : null}
          </Pressable>
          <IconButton name="trash-outline" label="Delete this analysis" onPress={() => remove(r)} />
        </View>
      )}
    />
  );
}

const OUTCOME: Record<Outcome, string> = { won: "won", lost: "lost", push: "stake back" };

function Record({ r }: { r: TrackRecord }) {
  const n = r.won + r.lost;
  return (
    <View style={s.record}>
      <T v="heading">{r.won} won, {r.lost} lost{r.push ? `, ${r.push} returned` : ""}</T>
      <T>EdgePick expected {percent(r.expected!)} of these top picks to win. {percent(r.actual!)} did.</T>
      {n < 50 ? <T v="small">{n} {n === 1 ? "pick is" : "picks are"} too few to judge the estimates by.</T> : null}
    </View>
  );
}

const s = StyleSheet.create({
  header: { paddingHorizontal: space.l, paddingTop: space.m, paddingBottom: space.l, gap: space.m },
  record: { backgroundColor: color.stand, padding: space.l, gap: space.xs, borderRadius: 6 },
  row: { flexDirection: "row", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.rail },
  main: { flex: 1, paddingLeft: space.l, paddingVertical: space.m, gap: 2 },
});
