import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, View } from "react-native";
import { useApp } from "../../src/state/AppState";
import { MatchForm, blankDraft, cleanDraft, draftProblem, type Draft } from "../../src/ui/MatchForm";
import { Button, Dock, Notice, T } from "../../src/ui/kit";
import { space } from "../../src/ui/theme";

export default function EditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { queue, updateMatch, removeMatch } = useApp();
  const item = queue.find((m) => m.id === id);
  const [draft, setDraft] = useState<Draft>(() => item ?? blankDraft());
  const [tried, setTried] = useState(false);
  const problem = draftProblem(draft);
  if (!item) {
    return (
      <View style={{ padding: space.l }}>
        <T>This match is no longer in the queue.</T>
      </View>
    );
  }
  const save = () => {
    setTried(true);
    if (problem) return;
    updateMatch(item.id, cleanDraft(draft));
    router.back();
  };
  const remove = () => {
    removeMatch(item.id);
    router.back();
  };
  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={90} style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: space.l, gap: space.l }}>
        {item.unsure ? <Notice tone="caution">Part of this row was hard to read. Check it before you save.</Notice> : null}
        <MatchForm draft={draft} onChange={setDraft} showErrors={tried} />
        {tried && problem ? <Notice tone="error">{problem}</Notice> : null}
      </ScrollView>
      <Dock>
        <Button kind="danger" label="Remove" onPress={remove} />
        <Button kind="primary" label="Save match" onPress={save} style={{ flex: 1 }} />
      </Dock>
    </KeyboardAvoidingView>
  );
}
