import * as SecureStore from "expo-secure-store";
import { db } from "./db";

export interface Settings {
  serverUrl: string;
  /** Kept in the Android Keystore, not in the database */
  token: string;
  historicalMode: boolean;
  allowSameMatchPicks: boolean;
  forceRefresh: boolean;
  minFairOdds: number;
}

/** A server address can be baked in at build time with EXPO_PUBLIC_API_URL. Never put a key there. */
const BUILT_IN_URL = process.env.EXPO_PUBLIC_API_URL ?? "";

export const DEFAULTS: Settings = {
  serverUrl: BUILT_IN_URL,
  token: "",
  historicalMode: false,
  allowSameMatchPicks: false,
  forceRefresh: false,
  minFairOdds: 1.18,
};

const TOKEN_KEY = "edgepick_access_token";

export async function loadSettings(): Promise<Settings> {
  const rows = await (await db()).getAllAsync<{ key: string; value: string }>("SELECT key, value FROM settings");
  const saved = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value) as unknown]));
  // The Keystore can lose its key after a device restore. Treat that as "no token yet".
  const token = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
  return { ...DEFAULTS, ...saved, token: token ?? "" };
}

export async function saveSetting<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void> {
  if (key === "token") {
    if (value) await SecureStore.setItemAsync(TOKEN_KEY, String(value));
    else await SecureStore.deleteItemAsync(TOKEN_KEY);
    return;
  }
  await (await db()).runAsync(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    [key, JSON.stringify(value)],
  );
}
