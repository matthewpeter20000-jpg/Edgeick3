import { Tabs } from "expo-router";
import { useApp } from "../../src/state/AppState";
import { Icon, type IconName } from "../../src/ui/kit";
import { color } from "../../src/ui/theme";

const icon = (name: IconName) =>
  function TabIcon({ color: tint }: { color: unknown }) {
    return <Icon name={name} size={24} tint={String(tint)} />;
  };

export default function TabsLayout() {
  const { queue } = useApp();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: color.night },
        tabBarStyle: { backgroundColor: color.night, borderTopColor: color.rail },
        tabBarActiveTintColor: color.floodlight,
        tabBarInactiveTintColor: color.mist,
        tabBarHideOnKeyboard: true,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Queue",
          tabBarIcon: icon("list"),
          tabBarBadge: queue.length || undefined,
          tabBarBadgeStyle: { backgroundColor: color.turfDeep, color: color.floodlight },
        }}
      />
      <Tabs.Screen name="results" options={{ title: "Results", tabBarIcon: icon("football-outline") }} />
      <Tabs.Screen name="settings" options={{ title: "Settings", tabBarIcon: icon("options-outline") }} />
    </Tabs>
  );
}
