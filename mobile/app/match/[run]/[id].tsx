import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { loadReport, setOutcome } from "../../../src/data/runs";
import { kickoff, percent, when } from "../../../src/lib/format";
import type { Cell, DossierSection, MatchReport, Outcome } from "../../../src/types";
import { ScoreGrid } from "../../../src/ui/ScoreGrid";
import { TierLabel } from "../../../src/ui/TierCard";
import { Chip, Icon, Notice, Rule, T } from "../../../src/ui/kit";
import { TAP, color, space } from "../../../src/ui/theme";

export default function MatchScreen() {
  const { run, id } = useLocalSearchParams<{ run: string; id: string }>();
  const [data, setData] = useState<{ report: MatchReport; outcome: Outcome | null } | null | undefined>(undefined);
  useEffect(() => {
    loadReport(run, id).then(setData, () => setData(null));
  }, [run, id]);
  if (data === undefined) return <View style={s.pad}><ActivityIndicator color={color.floodlight} /></View>;
  if (data === null) return <View style={s.pad}><T>This report is no longer on your phone.</T></View>;
  return <Report m={data.report} outcome={data.outcome} onOutcome={(o) => {
    setData({ ...data, outcome: o });
    void setOutcome(run, id, o);
  }} />;
}

const open = (url: string) => void Linking.openURL(url).catch(() => {});

function Report({ m, outcome, onOutcome }: { m: MatchReport; outcome: Outcome | null; onOutcome: (o: Outcome | null) => void }) {
  const { bottom } = useSafeAreaInsets();
  const f = m.fixture;
  const p = m.pick;
  /** Source ids become small numbers, in the order of the list at the end. */
  const number = useMemo(() => new Map(m.sources.map((x, i) => [x.id, i + 1])), [m.sources]);
  const url = useMemo(() => new Map(m.sources.map((x) => [x.id, x.url])), [m.sources]);
  const refs = (ids: string[]) => (
    <T v="small">
      {ids.map((i) => (number.has(i) ? (
        <T key={i} v="small" accessibilityRole="link" accessibilityLabel={`Source ${number.get(i)}`} style={s.ref} onPress={() => open(url.get(i)!)}>
          {" "}[{number.get(i)}]
        </T>
      ) : null))}
    </T>
  );
  const started = f?.kickoffUtc ? Date.parse(f.kickoffUtc) < Date.now() : false;

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: space.xxl + bottom }}>
      <View style={s.pad}>
        <View>
          <T v="title" accessibilityRole="header">{f?.home ?? m.input.home}</T>
          <T v="title" style={{ color: color.mist }}>v {f?.away ?? m.input.away}</T>
          {f ? (
            <T v="small" style={{ marginTop: space.xs }}>
              {[kickoff(f), f.competition, f.venue].filter(Boolean).join("\n")}
            </T>
          ) : null}
        </View>
        {m.status !== "ranked" ? <Notice tone={m.status === "failed" ? "error" : "caution"}>{m.reason ?? "Not ranked."}</Notice> : null}
        {p && m.score ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.m }}>
            <View style={{ flex: 1, gap: 2 }}>
              <T v="heading">{p.label}</T>
              {p.autoSuggested ? <T v="small">Suggested by the analysis</T> : null}
              {m.tier ? <TierLabel tier={m.tier} /> : null}
            </View>
            <T v="figure" style={{ color: color.turf }}>{percent(p.probability)}</T>
          </View>
        ) : null}
        {m.warnings.map((w) => <Notice key={w} tone="caution">{w}</Notice>)}
        {p && started ? (
          <View style={{ gap: space.s }}>
            <T v="strong">How did this pick end?</T>
            <View accessibilityRole="radiogroup" style={{ flexDirection: "row", gap: space.s }}>
              {([["won", "Won"], ["lost", "Lost"], ["push", "Stake back"]] as [Outcome, string][]).map(([o, label]) => (
                <Chip key={o} label={label} on={outcome === o} onPress={() => onOutcome(outcome === o ? null : o)} />
              ))}
            </View>
          </View>
        ) : null}
      </View>

      {p ? (
        <Section title="Price check">
          <Fact label="Fair odds from this estimate" value={p.fairOdds.toFixed(2)} />
          <Fact label="Bookmaker odds (median)" value={p.bookOdds ? p.bookOdds.toFixed(2) : "Not verified"} />
          <Fact label="Market's chance, margin removed" value={p.marketProbability != null ? percent(p.marketProbability) : "Not verified"} />
          {p.edge != null ? <Fact label="Expected return per unit staked" value={`${p.edge >= 0 ? "+" : ""}${(p.edge * 100).toFixed(1)}%`} /> : null}
          {p.pushProbability > 0.005 ? <Fact label="Chance the stake comes back" value={percent(p.pushProbability)} /> : null}
          {m.expectedGoals ? (
            <Fact label="Expected goals in this model" value={`${m.expectedGoals.home.toFixed(2)} - ${m.expectedGoals.away.toFixed(2)}`} />
          ) : null}
          {m.expectedGoals ? <T v="small">Based on {list(m.expectedGoals.basis)}.</T> : null}
        </Section>
      ) : null}

      {m.scoreGrid && m.winGrid && f && p ? (
        <Section title="Scorelines">
          <ScoreGrid grid={m.scoreGrid} wins={m.winGrid} home={f.home} away={f.away} label={p.label} />
        </Section>
      ) : null}

      {m.score ? (
        <Section title={`Safety score ${m.score.total} of 100`}>
          {m.score.parts.map((x) => (
            <View key={x.id} style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <T>{x.label}</T>
                <T>{x.value} <T v="small">({Math.round(x.weight * 100)}% of score)</T></T>
              </View>
              <View style={s.track}><View style={[s.fill, { width: `${Math.max(1, x.value)}%` }]} /></View>
              <T v="small">{x.note}</T>
            </View>
          ))}
          {m.score.penalties.map((x) => <Fact key={x.label} label={x.label} value={`-${x.points}`} tint={color.yellow} />)}
        </Section>
      ) : null}

      {m.devilsAdvocate ? (
        <Section title="How it loses">
          <T>{m.devilsAdvocate.howItLoses}</T>
          {m.devilsAdvocate.traps.map((t, i) => <Bullet key={i} text={t.note} />)}
          <T v="small">
            Fragility {m.devilsAdvocate.fragility} of 100. {{ hold: "The pick stands.", downgrade: "The pick was marked down.", avoid: "The challenge advised against this pick." }[m.devilsAdvocate.verdict]}
          </T>
        </Section>
      ) : null}

      {m.reasons.length || m.risks.length ? (
        <Section title="Why this estimate">
          {m.reasons.map((r, i) => (
            <View key={i} style={{ flexDirection: "row", gap: space.s }}>
              <T style={{ color: color.turf }}>+</T>
              <T style={{ flex: 1 }}>{r.text}{refs(r.sourceIds)}</T>
            </View>
          ))}
          {m.risks.map((r, i) => <Bullet key={i} text={r} />)}
        </Section>
      ) : null}

      {m.alternatives.length ? (
        <Section title="Other markets">
          {m.alternatives.map((a) => (
            <Fact key={a.code} label={a.label} value={`${percent(a.probability)}  at ${a.fairOdds.toFixed(2)}`} />
          ))}
          <T v="small">Odds shown are fair odds from this estimate.</T>
        </Section>
      ) : null}

      {m.dossier.length ? (
        <View style={{ marginTop: space.l }}>
          <T v="heading" accessibilityRole="header" style={{ paddingHorizontal: space.l, marginBottom: space.s }}>Research</T>
          {m.dossier.map((d) => <Dossier key={d.id} d={d} home={f?.home ?? "Home"} away={f?.away ?? "Away"} refs={refs} />)}
          <Rule />
        </View>
      ) : null}

      {m.confidence ? (
        <Section title={`Data confidence: ${m.confidence.level}`}>
          <T>{m.confidence.score} of 100 for completeness.</T>
          {m.confidence.missing.length ? <T v="small">Not verified: {m.confidence.missing.join(", ")}.</T> : null}
          {m.confidence.notes.map((n, i) => <T key={i} v="small">{n}</T>)}
          {m.researchedAt ? <T v="small">Researched {when(m.researchedAt)}.</T> : null}
        </Section>
      ) : null}

      {m.sources.length ? (
        <Section title="Sources">
          {m.sources.map((x, i) => (
            <Pressable key={x.id} accessibilityRole="link" onPress={() => open(x.url)} style={s.source}>
              <T v="small" style={{ width: 28 }}>{i + 1}</T>
              <T style={{ flex: 1, textDecorationLine: "underline" }} numberOfLines={2}>{x.title}</T>
              <Icon name="open-outline" size={16} tint={color.mist} />
            </Pressable>
          ))}
        </Section>
      ) : null}

      {m.searchQueries.length ? (
        <Section title="Google searches used">
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.s }}>
            {m.searchQueries.slice(0, 20).map((q) => (
              <Pressable key={q} accessibilityRole="link" onPress={() => open(`https://www.google.com/search?q=${encodeURIComponent(q)}`)} style={s.query}>
                <T v="small" style={{ color: color.floodlight }}>{q}</T>
              </Pressable>
            ))}
          </View>
        </Section>
      ) : null}
    </ScrollView>
  );
}

const list = (x: string[]) => (x.length < 2 ? x.join("") : `${x.slice(0, -1).join(", ")} and ${x.at(-1)}`);

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={s.section}>
      <T v="heading" accessibilityRole="header">{title}</T>
      {children}
    </View>
  );
}

function Fact({ label, value, tint }: { label: string; value: string; tint?: string }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space.m }}>
      <T style={{ flex: 1, color: color.mist }}>{label}</T>
      <T v="strong" style={tint ? { color: tint } : null}>{value}</T>
    </View>
  );
}

function Bullet({ text }: { text: string }) {
  return (
    <View style={{ flexDirection: "row", gap: space.s }}>
      <T style={{ color: color.yellow }}>-</T>
      <T style={{ flex: 1 }}>{text}</T>
    </View>
  );
}

function Dossier({ d, home, away, refs }: { d: DossierSection; home: string; away: string; refs: (ids: string[]) => ReactNode }) {
  const [on, setOn] = useState(false);
  const known = d.rows.filter((r) => [r.home, r.away, r.both].some((c) => c?.verified));
  const missing = d.rows.filter((r) => !known.includes(r)).map((r) => r.label);
  const cell = (c: Cell) => (
    <T style={c.verified ? null : { color: color.mist }}>
      {c.text}
      {refs(c.sourceIds)}
    </T>
  );
  return (
    <View>
      <Rule />
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: on }} onPress={() => setOn(!on)} android_ripple={{ color: color.rail }} style={s.fold}>
        <View style={{ flex: 1 }}>
          <T v="strong">{d.title}</T>
          <T v="small">{known.length} of {d.rows.length} verified</T>
        </View>
        <Icon name={on ? "chevron-up" : "chevron-down"} tint={color.mist} />
      </Pressable>
      {on ? (
        <View style={{ paddingHorizontal: space.l, paddingBottom: space.l, gap: space.l }}>
          {known.map((r) => (
            <View key={r.label} style={{ gap: space.xs }}>
              <T v="small">{r.label}</T>
              {r.both ? cell(r.both) : (
                <View style={{ flexDirection: "row", gap: space.l }}>
                  <View style={{ flex: 1 }}><T v="small" numberOfLines={1}>{home}</T>{cell(r.home!)}</View>
                  <View style={{ flex: 1 }}><T v="small" numberOfLines={1}>{away}</T>{cell(r.away!)}</View>
                </View>
              )}
            </View>
          ))}
          {missing.length ? <T v="small">Not verified: {missing.join(", ")}.</T> : null}
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  pad: { padding: space.l, gap: space.l },
  section: { paddingHorizontal: space.l, paddingTop: space.xl, gap: space.m },
  track: { height: 6, borderRadius: 3, backgroundColor: color.stand, overflow: "hidden" },
  fill: { height: 6, backgroundColor: color.mist },
  fold: { flexDirection: "row", alignItems: "center", paddingHorizontal: space.l, paddingVertical: space.m, minHeight: TAP },
  ref: { color: color.turf },
  source: { flexDirection: "row", alignItems: "center", minHeight: TAP, gap: space.s },
  query: { borderWidth: 1, borderColor: color.rail, borderRadius: 6, paddingHorizontal: space.m, paddingVertical: space.s },
});
