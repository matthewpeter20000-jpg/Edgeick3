import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, type ServiceCheck } from "../../src/data/api";
import { readServerUrl } from "../../src/lib/server";
import { useApp } from "../../src/state/AppState";
import { Button, Chip, Field, Icon, Notice, Rule, T, ToggleRow } from "../../src/ui/kit";
import { color, space } from "../../src/ui/theme";

const ODDS = [1.05, 1.18, 1.3, 1.5];

export default function SettingsScreen() {
  const { settings, setSetting } = useApp();
  const { top } = useSafeAreaInsets();
  const [url, setUrl] = useState(settings.serverUrl);
  const [token, setToken] = useState(settings.token);
  const [problem, setProblem] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [checks, setChecks] = useState<ServiceCheck[] | null>(null);
  const [busy, setBusy] = useState<"save" | "check" | null>(null);

  const save = async () => {
    const read = readServerUrl(url);
    setChecks(null);
    setMessage(null);
    if ("error" in read) return setProblem(read.error);
    setProblem(null);
    setUrl(read.url);
    const server = { serverUrl: read.url, token: token.trim() };
    setSetting("serverUrl", server.serverUrl);
    setSetting("token", server.token);
    setBusy("save");
    try {
      const status = await api.status(server);
      setMessage(
        status.ready
          ? { tone: "info", text: "Saved. The server is ready." }
          : { tone: "error", text: "Saved, but the server has no GEMINI_API_KEY yet, so it cannot do research." },
      );
    } catch (e) {
      setMessage({ tone: "error", text: `Saved, but: ${(e as Error).message}` });
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy("check");
    setMessage(null);
    try {
      setChecks((await api.checks(settings)).checks);
    } catch (e) {
      setChecks(null);
      setMessage({ tone: "error", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: space.l, paddingTop: top + space.m, gap: space.xl }}>
        <T v="title" accessibilityRole="header">Settings</T>

        <View style={{ gap: space.l }}>
          <T v="heading" accessibilityRole="header">Your server</T>
          <Field
            label="Server address"
            value={url}
            onChangeText={setUrl}
            placeholder="https://edgepick.example.com"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            error={problem}
            hint="All research and API keys live on this server, never in the app."
          />
          <Field
            label="Access token"
            value={token}
            onChangeText={setToken}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            hint="The APP_ACCESS_TOKEN you set on the server. Leave empty if you set none."
          />
          {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
          <View style={{ flexDirection: "row", gap: space.s }}>
            <Button kind="primary" label="Save server" busy={busy === "save"} disabled={busy !== null} onPress={save} style={{ flex: 1 }} />
            <Button label="Test data services" busy={busy === "check"} disabled={busy !== null || !settings.serverUrl} onPress={test} style={{ flex: 1 }} />
          </View>
          {checks?.map((c) => (
            <View key={c.name} style={{ flexDirection: "row", gap: space.m }}>
              <Icon
                name={c.state === "ok" ? "checkmark-circle" : c.state === "off" ? "remove-circle-outline" : "alert-circle"}
                tint={c.state === "ok" ? color.turf : c.state === "off" ? color.mist : color.red}
              />
              <View style={{ flex: 1 }}>
                <T v="strong">{c.name}</T>
                <T v="small">{c.detail}</T>
              </View>
            </View>
          ))}
        </View>

        <View>
          <T v="heading" accessibilityRole="header" style={{ marginBottom: space.s }}>Analysis</T>
          <ToggleRow
            label="Historical mode"
            hint="Analyse matches that have kicked off or finished. Results can leak into the estimate."
            value={settings.historicalMode}
            onChange={(v) => setSetting("historicalMode", v)}
          />
          <Rule />
          <ToggleRow
            label="Allow same-match picks"
            hint="Let two picks from one fixture into the top three."
            value={settings.allowSameMatchPicks}
            onChange={(v) => setSetting("allowSameMatchPicks", v)}
          />
          <Rule />
          <ToggleRow
            label="Always research afresh"
            hint="Ignore research from the last two hours. Uses more of your API quota."
            value={settings.forceRefresh}
            onChange={(v) => setSetting("forceRefresh", v)}
          />
          <Rule />
          <View style={{ gap: space.s, paddingTop: space.m }}>
            <T v="strong">Shortest odds to suggest</T>
            <T v="small">Auto-suggest skips markets that are nearly certain and pay almost nothing.</T>
            <View accessibilityRole="radiogroup" accessibilityLabel="Shortest odds to suggest" style={{ flexDirection: "row", gap: space.s }}>
              {ODDS.map((o) => (
                <Chip key={o} label={o.toFixed(2)} on={settings.minFairOdds === o} onPress={() => setSetting("minFairOdds", o)} />
              ))}
            </View>
          </View>
        </View>

        <T v="small">
          EdgePick gives estimates for adults, not guarantees. If betting stops being fun, take a break and talk to someone you trust or a local support line.
        </T>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
