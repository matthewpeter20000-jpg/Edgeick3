import Ionicons from "@expo/vector-icons/Ionicons";
import type { ComponentProps, ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TAP, color, space, type } from "./theme";

export type IconName = ComponentProps<typeof Ionicons>["name"];

export function T({ v = "body", style, ...rest }: TextProps & { v?: keyof typeof type }) {
  return <Text {...rest} style={[type[v], style]} />;
}

export function Icon({ name, size = 20, tint = color.floodlight }: { name: IconName; size?: number; tint?: string }) {
  return <Ionicons name={name} size={size} color={tint} />;
}

export function Button({
  label,
  onPress,
  kind = "quiet",
  icon,
  busy = false,
  disabled = false,
  style,
}: {
  label: string;
  onPress: () => void;
  kind?: "primary" | "quiet" | "danger";
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const off = disabled || busy;
  const ink = kind === "primary" ? color.night : kind === "danger" ? color.red : color.floodlight;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      android_ripple={{ color: kind === "primary" ? color.mist : color.rail }}
      style={[
        s.button,
        kind === "primary" ? s.primary : s.quiet,
        kind === "danger" && { borderColor: color.red },
        off && { opacity: 0.5 },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={ink} /> : icon ? <Icon name={icon} tint={ink} /> : null}
      <Text style={[type.strong, { color: ink, flexShrink: 1 }]}>{label}</Text>
    </Pressable>
  );
}

export function IconButton({ name, label, onPress, tint }: { name: IconName; label: string; onPress: () => void; tint?: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={s.iconButton} hitSlop={4}>
      <Icon name={name} size={22} tint={tint ?? color.mist} />
    </Pressable>
  );
}

export function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={[s.chip, on && s.chipOn]}
    >
      <Text style={[type.body, { color: on ? color.night : color.floodlight, fontWeight: on ? "600" : "400" }]}>{label}</Text>
    </Pressable>
  );
}

export function Field({ label, hint, error, ...input }: TextInputProps & { label: string; hint?: string; error?: string | null }) {
  return (
    <View style={{ gap: space.xs }}>
      <T v="small" style={{ color: color.floodlight }}>{label}</T>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={color.mist}
        selectionColor={color.turf}
        cursorColor={color.turf}
        {...input}
        style={[s.input, error ? { borderColor: color.red } : null, input.style]}
      />
      {error ? <T v="small" style={{ color: color.red }}>{error}</T> : hint ? <T v="small">{hint}</T> : null}
    </View>
  );
}

export function ToggleRow({ label, hint, value, onChange }: { label: string; hint: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={label}
      onPress={() => onChange(!value)}
      style={s.toggle}
    >
      <View style={{ flex: 1 }}>
        <T v="strong">{label}</T>
        <T v="small">{hint}</T>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        importantForAccessibility="no-hide-descendants"
        trackColor={{ false: color.rail, true: color.turfDeep }}
        thumbColor={value ? color.turf : color.mist}
      />
    </Pressable>
  );
}

/** A plain message with a coloured edge: yellow for caution, red for a failure, blue for neutral. */
export function Notice({ tone = "info", children }: { tone?: "info" | "caution" | "error"; children: ReactNode }) {
  const edge = tone === "error" ? color.red : tone === "caution" ? color.yellow : color.mist;
  return (
    <View accessibilityRole={tone === "error" ? "alert" : undefined} style={[s.notice, { borderLeftColor: edge }]}>
      {typeof children === "string" ? <T>{children}</T> : children}
    </View>
  );
}

/** Main actions sit at the bottom, where a thumb reaches them. */
export function Dock({ children, inTabs = false }: { children: ReactNode; inTabs?: boolean }) {
  const { bottom } = useSafeAreaInsets();
  return <View style={[s.dock, { paddingBottom: space.m + (inTabs ? 0 : bottom) }]}>{children}</View>;
}

export function Rule() {
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: color.rail }} />;
}

const s = StyleSheet.create({
  button: {
    minHeight: TAP,
    paddingHorizontal: space.l,
    paddingVertical: space.s,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.s,
    overflow: "hidden",
  },
  primary: { backgroundColor: color.floodlight },
  quiet: { borderWidth: 1, borderColor: color.rail },
  iconButton: { width: TAP, height: TAP, alignItems: "center", justifyContent: "center" },
  chip: {
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: color.rail,
    alignItems: "center",
    justifyContent: "center",
  },
  chipOn: { backgroundColor: color.floodlight, borderColor: color.floodlight },
  input: {
    minHeight: TAP,
    borderWidth: 1,
    borderColor: color.rail,
    borderRadius: 6,
    backgroundColor: color.stand,
    color: color.floodlight,
    fontSize: 16,
    paddingHorizontal: space.m,
    paddingVertical: space.s,
  },
  toggle: { flexDirection: "row", alignItems: "center", gap: space.l, minHeight: TAP, paddingVertical: space.s },
  notice: { borderLeftWidth: 3, paddingLeft: space.m, paddingVertical: space.xs },
  dock: {
    flexDirection: "row",
    gap: space.s,
    paddingHorizontal: space.l,
    paddingTop: space.m,
    backgroundColor: color.night,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.rail,
  },
});
