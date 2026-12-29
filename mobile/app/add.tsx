import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Image, KeyboardAvoidingView, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { ApiError, api } from "../src/data/api";
import { describeMarket } from "../src/lib/markets";
import { parseMarket, parseMatches } from "../src/lib/parseMatches";
import { MAX_MATCHES, useApp } from "../src/state/AppState";
import { MatchForm, blankDraft, cleanDraft, draftProblem, type Draft } from "../src/ui/MatchForm";
import { Button, Chip, Dock, Icon, IconButton, Notice, T } from "../src/ui/kit";
import { color, space, type } from "../src/ui/theme";

type Mode = "paste" | "photo" | "manual";
const MODES: [Mode, string][] = [["paste", "Paste list"], ["photo", "Screenshots"], ["manual", "Type it"]];
const MAX_IMAGES = 5;

export default function AddScreen() {
  const params = useLocalSearchParams<{ mode?: string }>();
  const [mode, setMode] = useState<Mode>(MODES.some(([m]) => m === params.mode) ? (params.mode as Mode) : "paste");
  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={90} style={{ flex: 1 }}>
      <View accessibilityRole="tablist" style={s.modes}>
        {MODES.map(([m, label]) => <Chip key={m} label={label} on={mode === m} onPress={() => setMode(m)} />)}
      </View>
      {mode === "paste" ? <Paste /> : mode === "photo" ? <Photo /> : <Manual />}
    </KeyboardAvoidingView>
  );
}

/** Adds rows and goes back to the queue. */
function useAdd() {
  const { addMatches, queue } = useApp();
  const room = MAX_MATCHES - queue.length;
  return {
    room,
    add(rows: Draft[]) {
      addMatches(rows);
      router.back();
    },
  };
}

const matches = (n: number) => `${n} ${n === 1 ? "match" : "matches"}`;

function RoomNotice({ found, room }: { found: number; room: number }) {
  return found > room ? (
    <Notice tone="caution">
      {room > 0 ? `The queue has room for ${room} more, so only the first ${room} will be added.` : "The queue is full. Remove a match first."}
    </Notice>
  ) : null;
}

function Preview({ rows, onRemove }: { rows: Draft[]; onRemove?: (i: number) => void }) {
  return (
    <View>
      {rows.map((r, i) => (
        <View key={i} style={s.preview}>
          <View style={{ flex: 1 }}>
            <T v="strong">{r.home} v {r.away}</T>
            <T v="small">
              {[describeMarket(r.market, r.home, r.away), r.league, r.date].filter(Boolean).join(", ")}
            </T>
            {r.unsure ? <T v="small" style={{ color: color.yellow }}>Check this row</T> : null}
          </View>
          {onRemove ? <IconButton name="close" label={`Leave out ${r.home} v ${r.away}`} onPress={() => onRemove(i)} /> : null}
        </View>
      ))}
    </View>
  );
}

function Paste() {
  const { add, room } = useAdd();
  const [text, setText] = useState("");
  const { rows, unread } = useMemo(() => parseMatches(text), [text]);
  const drafts: Draft[] = rows.map((r) => ({ ...r, league: r.league, date: r.date }));
  const n = Math.min(rows.length, Math.max(room, 0));
  return (
    <>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.body}>
        <TextInput
          accessibilityLabel="Match list"
          multiline
          value={text}
          onChangeText={setText}
          autoCorrect={false}
          placeholder={"1. Arsenal vs Chelsea - W1\nLiverpool v Everton\nPSG vs Lyon - Over 2.5"}
          placeholderTextColor={color.mist}
          selectionColor={color.turf}
          style={s.paste}
          textAlignVertical="top"
        />
        <RoomNotice found={rows.length} room={room} />
        {unread.length ? (
          <Notice tone="caution">
            {`No match found in: ${unread.slice(0, 3).map((u) => `"${u.slice(0, 50)}"`).join(", ")}${unread.length > 3 ? ` and ${unread.length - 3} more lines` : ""}`}
          </Notice>
        ) : null}
        <Preview rows={drafts} />
      </ScrollView>
      <Dock>
        <Button
          kind="primary"
          style={{ flex: 1 }}
          disabled={!n}
          label={n ? `Add ${matches(n)}` : "Paste a list to start"}
          onPress={() => add(drafts)}
        />
      </Dock>
    </>
  );
}

function Photo() {
  const { settings } = useApp();
  const { add, room } = useAdd();
  const [images, setImages] = useState<string[]>([]);
  const [rows, setRows] = useState<Draft[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const take = (r: ImagePicker.ImagePickerResult) => {
    if (r.canceled) return;
    setRows(null);
    setError(null);
    setImages((old) => [...new Set([...old, ...r.assets.map((a) => a.uri)])].slice(0, MAX_IMAGES));
  };
  const pick = async () => {
    try {
      take(
        await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          allowsMultipleSelection: true,
          selectionLimit: MAX_IMAGES - images.length,
          quality: 1,
        }),
      );
    } catch {
      setError("The gallery could not be opened.");
    }
  };
  const shoot = async () => {
    try {
      const ok = await ImagePicker.requestCameraPermissionsAsync();
      if (!ok.granted) {
        setError("EdgePick needs camera access to take a photo. You can allow it in Android settings, or pick a screenshot instead.");
        return;
      }
      take(await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1 }));
    } catch {
      setError("The camera could not be opened.");
    }
  };

  const read = async () => {
    setBusy(true);
    setError(null);
    try {
      const files = [];
      for (const uri of images) {
        // Shrinking first keeps uploads small. Text in a screenshot stays readable at this size.
        const image = await ImageManipulator.manipulate(uri, { maxWidth: 1600, maxHeight: 2600 }).renderAsync();
        const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8, base64: true });
        if (!saved.base64) throw new Error("no image data");
        files.push({ mimeType: "image/jpeg", data: saved.base64 });
      }
      const result = await api.readScreenshots(settings, files);
      setRows(
        result.rows.map((r) => {
          const market = r.market ? parseMarket(r.market, r.home, r.away) : null;
          return {
            home: r.home,
            away: r.away,
            league: r.league ?? undefined,
            date: r.date && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : undefined,
            market: market?.market ?? { kind: "auto" as const },
            // A pick that was printed but not understood needs the user's eye.
            unsure: r.unclear || Boolean(r.market && !market) || Boolean(market?.unsure),
          };
        }),
      );
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "One of these images could not be opened. Remove it and try again.");
    } finally {
      setBusy(false);
    }
  };

  const n = rows ? Math.min(rows.length, Math.max(room, 0)) : 0;
  return (
    <>
      <ScrollView contentContainerStyle={s.body}>
        {images.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.s }}>
            {images.map((uri, i) => (
              <View key={uri}>
                <Image source={{ uri }} accessibilityLabel={`Screenshot ${i + 1}`} style={s.thumb} />
                <View style={s.thumbRemove}>
                  <IconButton
                    name="close-circle"
                    label={`Remove screenshot ${i + 1}`}
                    tint={color.floodlight}
                    onPress={() => {
                      setImages(images.filter((u) => u !== uri));
                      setRows(null);
                    }}
                  />
                </View>
              </View>
            ))}
          </ScrollView>
        ) : (
          <View style={{ gap: space.s }}>
            <Icon name="images-outline" size={40} tint={color.mist} />
            <T>Choose up to {MAX_IMAGES} screenshots. EdgePick reads the matches and any picks on them, and you check the result before it goes in the queue.</T>
          </View>
        )}
        {error ? <Notice tone="error">{error}</Notice> : null}
        {rows && !rows.length ? <Notice tone="caution">No matches found in these images. Try a clearer screenshot.</Notice> : null}
        {rows?.length ? (
          <>
            <T v="heading">Found {matches(rows.length)}</T>
            <RoomNotice found={rows.length} room={room} />
            <Preview rows={rows} onRemove={(i) => setRows(rows.filter((_, j) => j !== i))} />
            <T v="small">You can edit any row in the queue.</T>
          </>
        ) : null}
        {images.length < MAX_IMAGES && !busy ? (
          <View style={{ flexDirection: "row", gap: space.s }}>
            <Button label="Choose images" icon="images-outline" onPress={pick} style={{ flex: 1 }} />
            <Button label="Take photo" icon="camera-outline" onPress={shoot} style={{ flex: 1 }} />
          </View>
        ) : null}
      </ScrollView>
      <Dock>
        {rows?.length ? (
          <Button kind="primary" style={{ flex: 1 }} disabled={!n} label={`Add ${matches(n)}`} onPress={() => add(rows)} />
        ) : (
          <Button
            kind="primary"
            style={{ flex: 1 }}
            disabled={!images.length}
            busy={busy}
            label={busy ? "Reading screenshots" : images.length > 1 ? `Read ${images.length} screenshots` : "Read screenshot"}
            onPress={read}
          />
        )}
      </Dock>
    </>
  );
}

function Manual() {
  const { addMatches } = useApp();
  const { add, room } = useAdd();
  const [draft, setDraft] = useState(blankDraft);
  const [tried, setTried] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const problem = draftProblem(draft);
  const submit = (another: boolean) => {
    setTried(true);
    setAdded(null);
    if (problem) return;
    const clean = cleanDraft(draft);
    if (!another) return add([clean]);
    addMatches([clean]);
    setAdded(`Added ${clean.home} v ${clean.away}.`);
    // The next match is usually from the same league and day.
    setDraft({ ...blankDraft(), league: clean.league, date: clean.date });
    setTried(false);
  };
  return (
    <>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.body}>
        {added ? <Notice>{added}</Notice> : null}
        {room <= 0 ? <RoomNotice found={1} room={room} /> : null}
        <MatchForm draft={draft} onChange={setDraft} showErrors={tried} />
        {tried && problem ? <Notice tone="error">{problem}</Notice> : null}
      </ScrollView>
      <Dock>
        <Button label="Add another" disabled={room <= 1} onPress={() => submit(true)} />
        <Button kind="primary" style={{ flex: 1 }} label="Add match" disabled={room <= 0} onPress={() => submit(false)} />
      </Dock>
    </>
  );
}

const s = StyleSheet.create({
  modes: { flexDirection: "row", gap: space.s, paddingHorizontal: space.l, paddingVertical: space.s },
  body: { padding: space.l, gap: space.l },
  paste: {
    ...type.body,
    minHeight: 150,
    borderWidth: 1,
    borderColor: color.rail,
    borderRadius: 6,
    backgroundColor: color.stand,
    padding: space.m,
  },
  preview: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: space.m,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.rail,
  },
  thumb: { width: 120, height: 200, borderRadius: 6, backgroundColor: color.stand },
  thumbRemove: { position: "absolute", top: 0, right: 0 },
});
