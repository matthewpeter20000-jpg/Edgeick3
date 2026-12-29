import { Platform, StyleSheet } from "react-native";

/**
 * A night match: deep blue stands, floodlight white, turf green where a pick wins.
 * Yellow and red appear only as the referee's cards, on Risky and Avoid.
 */
export const color = {
  night: "#12203A",
  stand: "#1B2C4D",
  rail: "#2F446E",
  floodlight: "#F4F1E8",
  mist: "#A9B7D0",
  turf: "#6FD19C",
  turfDeep: "#1F5A46",
  yellow: "#F2C230",
  red: "#EF6A5B",
} as const;

export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 } as const;

/** Android ships a condensed cut of its system face. Club names are long, so headings use it. */
const condensed = Platform.select({ android: "sans-serif-condensed", default: undefined });

export const type = StyleSheet.create({
  title: { fontFamily: condensed, fontWeight: "700", fontSize: 30, lineHeight: 34, color: color.floodlight },
  heading: { fontFamily: condensed, fontWeight: "700", fontSize: 21, lineHeight: 26, color: color.floodlight },
  strong: { fontSize: 16, lineHeight: 22, fontWeight: "600", color: color.floodlight },
  body: { fontSize: 15, lineHeight: 22, color: color.floodlight },
  small: { fontSize: 13, lineHeight: 18, color: color.mist },
  figure: { fontFamily: condensed, fontWeight: "700", fontSize: 44, lineHeight: 48, color: color.floodlight, fontVariant: ["tabular-nums"] },
});

/** Smallest comfortable touch target on Android. */
export const TAP = 48;
