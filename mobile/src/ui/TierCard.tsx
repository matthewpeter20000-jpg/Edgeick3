import { View } from "react-native";
import { TIERS, type Tier } from "../types";
import { T } from "./kit";
import { color, space } from "./theme";

const LOOK: Record<Tier, { fill: string; edge: string }> = {
  1: { fill: color.turf, edge: color.turf },
  2: { fill: color.turfDeep, edge: color.turf },
  3: { fill: "transparent", edge: color.mist },
  4: { fill: color.yellow, edge: color.yellow },
  5: { fill: color.red, edge: color.red },
};

/** A referee's card. Risky picks are booked, avoided ones are sent off. */
export function TierCard({ tier, size = 16 }: { tier: Tier; size?: number }) {
  const l = LOOK[tier];
  return (
    <View
      style={{
        width: size * 0.7,
        height: size,
        borderRadius: 2,
        borderWidth: 1.5,
        borderColor: l.edge,
        backgroundColor: l.fill,
        transform: [{ rotate: "6deg" }],
      }}
    />
  );
}

export function TierLabel({ tier }: { tier: Tier }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.s }}>
      <TierCard tier={tier} />
      <T v="small" style={{ color: color.floodlight }}>
        Tier {tier}, {TIERS[tier]}
      </T>
    </View>
  );
}
