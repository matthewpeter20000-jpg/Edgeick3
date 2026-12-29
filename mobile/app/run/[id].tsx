import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Share, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { kickoff, percent, shareText } from "../../src/lib/format";
import { useRun } from "../../src/state/useRun";
import { TIERS, type MatchReport, type MatchStage, type Run, type RunProgress, type Tier } from "../../src/types";
import { ScoreGrid } from "../../src/ui/ScoreGrid";
import { TierCard, TierLabel } from "../../src/ui/TierCard";
import { Button, Dock, Icon, Notice, T, type IconName } from "../../src/ui/kit";
import { color, space } from "../../src/ui/theme";

export default function RunScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { run, missing, offline, cancel } = useRun(id);
  if (missing) return <View style={s.pad}><T>This analysis is no longer on your phone.</T></View>;
  if (!run) return <View style={s.pad}><ActivityIndicator color={color.floodlight} /></View>;
  return run.status === "running" ? <Progress run={run} offline={offline} cancel={cancel} /> : <Results run={run} />;
}

/* ---------- While the server works ---------- */

const STAGES: Record<MatchStage, { text: string; icon: IconName | null; done: number }> = {
  queued: { text: "Waiting", icon: "ellipse-outline", done: 0 },
  verifying: { text: "Confirming the fixture", icon: null, done: 0.1 },
  researching: { text: "Reading form, team news and odds", icon: null, done: 0.25 },
  scoring: { text: "Working out probabilities", icon: null, done: 0.8 },
  challenging: { text: "Looking for ways it loses", icon: null, done: 0.9 },
  done: { text: "Researched", icon: "checkmark-circle", done: 1 },
  skipped: { text: "Skipped", icon: "remove-circle-outline", done: 1 },
  failed: { text: "Failed", icon: "alert-circle-outline", done: 1 },
};

function Progress({ run, offline, cancel }: { run: Run; offline: string | null; cancel: () => Promise<unknown> }) {
  const [stopping, setStopping] = useState(false);
  const total = run.progress.length;
  const finished = run.progress.filter((p) => STAGES[p.stage].done === 1).length;
  const share = run.progress.reduce((sum, p) => sum + STAGES[p.stage].done, 0) / Math.max(total, 1);
  return (
    <>
      <ScrollView contentContainerStyle={s.pad}>
        <T v="title" accessibilityRole="header">Researching {total} {total === 1 ? "match" : "matches"}</T>
        <View
          accessibilityRole="progressbar"
          accessibilityValue={{ min: 0, max: total, now: finished }}
          style={s.track}
        >
          <View style={[s.fill, { width: `${Math.round(share * 100)}%` }]} />
        </View>
        <T>{finished} of {total} done. You can leave this screen or close the app. The server keeps working.</T>
        {offline ? <Notice tone="caution">{`${offline} Trying again.`}</Notice> : null}
        <View>{run.progress.map((p) => <ProgressRow key={p.id} p={p} />)}</View>
      </ScrollView>
      <Dock>
        <Button
          label={stopping ? "Stopping" : "Stop analysis"}
          busy={stopping}
          style={{ flex: 1 }}
          onPress={() => {
            setStopping(true);
            cancel().catch(() => setStopping(false));
          }}
        />
      </Dock>
    </>
  );
}

function ProgressRow({ p }: { p: RunProgress }) {
  const stage = STAGES[p.stage];
  const tint = p.stage === "done" ? color.turf : p.stage === "failed" ? color.red : color.mist;
  return (
    <View style={s.progressRow}>
      <View style={{ width: 24, paddingTop: 2 }}>
        {stage.icon ? <Icon name={stage.icon} tint={tint} /> : <ActivityIndicator size="small" color={color.floodlight} />}
      </View>
      <View style={{ flex: 1 }}>
        <T v="strong">{p.home} v {p.away}</T>
        <T v="small">{p.message ?? stage.text}</T>
      </View>
    </View>
  );
}

/* ---------- Results ---------- */

function Results({ run }: { run: Run }) {
  const { bottom } = useSafeAreaInsets();
  const open = (m: MatchReport) => router.push(`/match/${run.id}/${encodeURIComponent(m.id)}`);
  const top = run.topPicks.map((id) => run.matches.find((m) => m.id === id)).filter((m): m is MatchReport => Boolean(m));
  const rest = run.matches.filter((m) => m.status === "ranked" && !m.rank);
  const left = run.matches.filter((m) => m.status !== "ranked");

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: space.xxl + bottom }}>
      {run.status !== "complete" ? (
        <View style={s.pad}>
          <T v="title" accessibilityRole="header">{run.status === "cancelled" ? "Analysis stopped" : "Analysis failed"}</T>
          <Notice tone={run.status === "cancelled" ? "info" : "error"}>
            {run.status === "cancelled" ? "Your matches are still in the queue. Research that finished is reused if you run it again soon." : (run.error ?? "Something went wrong.")}
          </Notice>
          <Button label="Back to the queue" onPress={() => router.navigate("/")} style={{ alignSelf: "flex-start" }} />
        </View>
      ) : null}

      {top[0] ? <Best m={top[0]} onOpen={() => open(top[0]!)} /> : null}
      {top.slice(1).map((m) => <RunnerUp key={m.id} m={m} onOpen={() => open(m)} />)}

      {run.status === "complete" ? (
        <View style={s.pad}>
          {run.notes.map((n) => <Notice key={n} tone={top.length < 3 ? "caution" : "info"}>{n}</Notice>)}
          <T v="small">These are estimates, not certainties. Even a 75% pick loses one time in four, so only stake what you can afford to lose.</T>
          {top.length ? (
            <Button
              label="Share top picks"
              icon="share-social-outline"
              onPress={() => void Share.share({ message: shareText(top) })}
              style={{ alignSelf: "flex-start" }}
            />
          ) : null}
        </View>
      ) : null}

      {([1, 2, 3, 4, 5] as Tier[]).map((tier) => {
        const group = rest.filter((m) => m.tier === tier);
        return group.length ? (
          <View key={tier} style={{ marginTop: space.l }}>
            <View style={s.groupHead}>
              <TierCard tier={tier} size={20} />
              <T v="heading" accessibilityRole="header">Tier {tier}, {TIERS[tier]}</T>
            </View>
            {group.map((m) => <Line key={m.id} m={m} onOpen={() => open(m)} />)}
          </View>
        ) : null;
      })}

      {left.length ? (
        <View style={{ marginTop: space.l }}>
          <View style={s.groupHead}><T v="heading" accessibilityRole="header">Not ranked</T></View>
          {left.map((m) => <Line key={m.id} m={m} onOpen={() => open(m)} />)}
        </View>
      ) : null}
    </ScrollView>
  );
}

function Best({ m, onOpen }: { m: MatchReport; onOpen: () => void }) {
  const f = m.fixture!;
  const p = m.pick!;
  return (
    <View style={s.best}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: space.s }}>
        <T v="strong" style={{ color: color.turf }}>#1 best pick</T>
        <TierLabel tier={m.tier!} />
      </View>
      <View>
        <T v="title" accessibilityRole="header">{f.home}</T>
        <T v="title" style={{ color: color.mist }}>v {f.away}</T>
        <T v="small" style={{ marginTop: space.xs }}>{kickoff(f)}</T>
        {f.competition ? <T v="small">{f.competition}</T> : null}
      </View>
      <View style={s.verdict}>
        <View style={{ flex: 1 }}>
          <T v="heading">{p.label}</T>
          <T v="small">
            Fair odds {p.fairOdds.toFixed(2)}
            {p.bookOdds ? `, bookmakers ${p.bookOdds.toFixed(2)}` : ""}
          </T>
          <T v="small">Safety score {m.score!.total} of 100</T>
        </View>
        <T v="figure" style={{ color: color.turf }}>{percent(p.probability)}</T>
      </View>
      {m.scoreGrid && m.winGrid ? <ScoreGrid grid={m.scoreGrid} wins={m.winGrid} home={f.home} away={f.away} label={p.label} /> : null}
      {m.devilsAdvocate ? (
        <View>
          <T v="strong">How it loses</T>
          <T>{m.devilsAdvocate.howItLoses}</T>
        </View>
      ) : null}
      <Button kind="primary" label="Open full report" onPress={onOpen} />
    </View>
  );
}

function RunnerUp({ m, onOpen }: { m: MatchReport; onOpen: () => void }) {
  const f = m.fixture!;
  const p = m.pick!;
  return (
    <Pressable accessibilityRole="button" onPress={onOpen} android_ripple={{ color: color.rail }} style={s.runner}>
      <T v="figure" style={{ fontSize: 30, lineHeight: 34, width: 42 }}>#{m.rank}</T>
      <View style={{ flex: 1, gap: 2 }}>
        <T v="heading">{f.home}</T>
        <T v="heading" style={{ color: color.mist }}>v {f.away}</T>
        <T>{p.label}</T>
        <T v="small">{kickoff(f)}</T>
        <TierLabel tier={m.tier!} />
      </View>
      <View style={{ alignItems: "flex-end" }}>
        <T v="figure" style={{ fontSize: 30, lineHeight: 34 }}>{percent(p.probability)}</T>
        <T v="small">Score {m.score!.total}</T>
      </View>
    </Pressable>
  );
}

function Line({ m, onOpen }: { m: MatchReport; onOpen: () => void }) {
  const home = m.fixture?.home ?? m.input.home;
  const away = m.fixture?.away ?? m.input.away;
  return (
    <Pressable accessibilityRole="button" onPress={onOpen} android_ripple={{ color: color.rail }} style={s.item}>
      <View style={{ flex: 1 }}>
        <T v="strong">{home} v {away}</T>
        <T v="small">{m.status === "ranked" ? m.pick!.label : m.reason}</T>
      </View>
      {m.status === "ranked" ? (
        <View style={{ alignItems: "flex-end" }}>
          <T v="strong">{percent(m.pick!.probability)}</T>
          <T v="small">Score {m.score!.total}</T>
        </View>
      ) : null}
    </Pressable>
  );
}

const s = StyleSheet.create({
  pad: { padding: space.l, gap: space.m },
  track: { height: 8, borderRadius: 4, backgroundColor: color.stand, overflow: "hidden" },
  fill: { height: 8, backgroundColor: color.turf },
  progressRow: {
    flexDirection: "row",
    gap: space.m,
    paddingVertical: space.m,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.rail,
  },
  best: { backgroundColor: color.stand, padding: space.l, gap: space.l },
  verdict: { flexDirection: "row", alignItems: "center", gap: space.m },
  runner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.s,
    paddingHorizontal: space.l,
    paddingVertical: space.l,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: color.rail,
  },
  groupHead: { flexDirection: "row", alignItems: "center", gap: space.m, paddingHorizontal: space.l, paddingBottom: space.xs },
  item: { flexDirection: "row", alignItems: "center", gap: space.m, paddingHorizontal: space.l, paddingVertical: space.m, minHeight: 56 },
});
