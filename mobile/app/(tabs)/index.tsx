import { router } from "expo-router";
import { useState } from "react";
import { Alert, FlatList, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ApiError, api } from "../../src/data/api";
import { saveRun } from "../../src/data/runs";
import { deviceTimeZone, shortDay } from "../../src/lib/format";
import { describeMarket } from "../../src/lib/markets";
import { MAX_MATCHES, useApp } from "../../src/state/AppState";
import type { QueueItem } from "../../src/types";
import { Button, Dock, Icon, IconButton, Notice, T, type IconName } from "../../src/ui/kit";
import { color, space } from "../../src/ui/theme";

export default function QueueScreen() {
  const app = useApp();
  const { top } = useSafeAreaInsets();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const { queue, settings } = app;
  const full = queue.length >= MAX_MATCHES;
  const unsure = queue.filter((m) => m.unsure).length;

  const run = async () => {
    setStarting(true);
    setError(null);
    try {
      const started = await api.startRun(
        settings,
        queue.map(({ unsure: _, ...m }) => m),
        {
          timeZone: deviceTimeZone(),
          historicalMode: settings.historicalMode,
          allowSameMatchPicks: settings.allowSameMatchPicks,
          forceRefresh: settings.forceRefresh,
          minFairOdds: settings.minFairOdds,
        },
      );
      await saveRun(started);
      router.push(`/run/${started.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError("The analysis could not be started.", "unknown", null));
    } finally {
      setStarting(false);
    }
  };

  const clear = () =>
    Alert.alert("Clear the queue?", `This removes all ${queue.length} matches.`, [
      { text: "Keep them", style: "cancel" },
      { text: "Clear queue", style: "destructive", onPress: app.clearQueue },
    ]);

  return (
    <View style={{ flex: 1, paddingTop: top }}>
      <FlatList
        data={queue}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ paddingBottom: space.xl, flexGrow: 1 }}
        ListHeaderComponent={
          <View style={s.header}>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <T v="title" accessibilityRole="header" style={{ flex: 1 }}>Match queue</T>
              {queue.length ? <IconButton name="trash-outline" label="Clear the queue" onPress={clear} /> : null}
            </View>
            {queue.length ? (
              <T v="small">
                {queue.length} of {MAX_MATCHES} matches. Tap one to change it.
              </T>
            ) : null}
            {app.storageError ? <Notice tone="error">{app.storageError}</Notice> : null}
            {error ? (
              <Notice tone="error">
                <T>{error.message}</T>
                {error.code === "no_server" || error.code === "unreachable" || error.code === "bad_token" ? (
                  <Button label="Open Settings" onPress={() => router.navigate("/settings")} style={{ marginTop: space.s, alignSelf: "flex-start" }} />
                ) : null}
              </Notice>
            ) : null}
            {unsure ? (
              <Notice tone="caution">
                {`${unsure} ${unsure === 1 ? "row needs" : "rows need"} a look before you run. They are marked below.`}
              </Notice>
            ) : null}
            {settings.historicalMode ? (
              <Notice>Historical mode is on, so finished matches will be analysed too.</Notice>
            ) : null}
          </View>
        }
        ItemSeparatorComponent={() => <View style={s.line} />}
        renderItem={({ item }) => <Row item={item} onRemove={() => app.removeMatch(item.id)} />}
        ListEmptyComponent={<Empty />}
      />
      {queue.length ? (
        <Dock inTabs>
          <Button
            label={full ? "Queue full" : "Add"}
            icon="add"
            disabled={full}
            onPress={() => router.push("/add")}
          />
          <Button
            kind="primary"
            label={starting ? "Starting" : "Run deep analysis"}
            busy={starting}
            onPress={run}
            style={{ flex: 1 }}
          />
        </Dock>
      ) : null}
    </View>
  );
}

function Row({ item, onRemove }: { item: QueueItem; onRemove: () => void }) {
  const detail = [item.league, item.date ? shortDay(item.date) : null].filter(Boolean).join(", ");
  return (
    <View style={s.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityHint="Opens this match for editing"
        onPress={() => router.push(`/edit/${item.id}`)}
        android_ripple={{ color: color.rail }}
        style={s.rowMain}
      >
        <T v="heading">{item.home}</T>
        <T v="heading" style={{ color: color.mist }}>v {item.away}</T>
        {detail ? <T v="small">{detail}</T> : null}
        <T style={{ marginTop: space.xs }}>{describeMarket(item.market, item.home, item.away)}</T>
        {item.unsure ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Icon name="alert-circle" size={16} tint={color.yellow} />
            <T v="small" style={{ color: color.yellow }}>Check this row</T>
          </View>
        ) : null}
      </Pressable>
      <IconButton name="close" label={`Remove ${item.home} v ${item.away}`} onPress={onRemove} />
    </View>
  );
}

const WAYS: { mode: string; icon: IconName; title: string; text: string }[] = [
  { mode: "paste", icon: "clipboard-outline", title: "Paste a list", text: "One match per line, with or without a pick." },
  { mode: "photo", icon: "image-outline", title: "Read screenshots", text: "Betting slips, tips or fixture lists." },
  { mode: "manual", icon: "create-outline", title: "Type a match", text: "Two teams are enough." },
];

function Empty() {
  return (
    <View style={{ paddingHorizontal: space.l, gap: space.xl }}>
      <T>Add up to {MAX_MATCHES} upcoming matches. EdgePick researches each one and picks the three safest.</T>
      <View>
        {WAYS.map((w) => (
          <Pressable
            key={w.mode}
            accessibilityRole="button"
            onPress={() => router.push(`/add?mode=${w.mode}`)}
            android_ripple={{ color: color.rail }}
            style={s.way}
          >
            <Icon name={w.icon} size={28} />
            <View style={{ flex: 1 }}>
              <T v="heading">{w.title}</T>
              <T v="small">{w.text}</T>
            </View>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  header: { paddingHorizontal: space.l, paddingTop: space.m, paddingBottom: space.l, gap: space.s },
  row: { flexDirection: "row", alignItems: "flex-start" },
  rowMain: { flex: 1, paddingLeft: space.l, paddingVertical: space.m },
  line: { height: StyleSheet.hairlineWidth, backgroundColor: color.rail, marginLeft: space.l },
  way: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.l,
    paddingVertical: space.l,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.rail,
  },
});
