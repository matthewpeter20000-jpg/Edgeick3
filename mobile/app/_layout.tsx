import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { AppStateProvider, useApp } from "../src/state/AppState";
import { color } from "../src/ui/theme";

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  return (
    <AppStateProvider>
      <StatusBar style="light" />
      <Screens />
    </AppStateProvider>
  );
}

function Screens() {
  const { ready } = useApp();
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);
  if (!ready) return null;
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: color.night },
        headerTintColor: color.floodlight,
        headerShadowVisible: false,
        contentStyle: { backgroundColor: color.night },
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="add" options={{ title: "Add matches", presentation: "modal" }} />
      <Stack.Screen name="edit/[id]" options={{ title: "Edit match", presentation: "modal" }} />
      <Stack.Screen name="run/[id]" options={{ title: "Analysis" }} />
      <Stack.Screen name="match/[run]/[id]" options={{ title: "Match report" }} />
    </Stack>
  );
}
