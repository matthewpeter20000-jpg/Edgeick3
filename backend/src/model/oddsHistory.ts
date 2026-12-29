import { hash, type JsonStore } from "../lib/store.js";

export interface OddsSnapshot {
  at: string;
  /** Margin-free probabilities by market code */
  probabilities: Record<string, number>;
}

/**
 * Remembers the prices seen each time a fixture is researched. That gives real line movement
 * without a paid historical feed, as long as the match is analysed more than once.
 */
export class OddsHistory {
  constructor(private readonly store: JsonStore) {}

  /** Adds a snapshot and returns the earliest one on record, if it is at least 30 minutes older. */
  async record(fixtureKey: string, now: OddsSnapshot): Promise<OddsSnapshot | null> {
    const id = hash(fixtureKey);
    const list = (await this.store.read<OddsSnapshot[]>(id)) ?? [];
    const last = list.at(-1);
    if (!last || Date.parse(now.at) - Date.parse(last.at) > 10 * 60_000) {
      await this.store.write(id, [...list, now].slice(-40));
    }
    const first = list[0];
    return first && Date.parse(now.at) - Date.parse(first.at) >= 30 * 60_000 ? first : null;
  }

  async sweep(maxAgeMs: number): Promise<void> {
    for (const id of await this.store.ids()) {
      const list = await this.store.read<OddsSnapshot[]>(id);
      const last = list?.at(-1);
      if (!last || Date.now() - Date.parse(last.at) > maxAgeMs) await this.store.remove(id);
    }
  }
}
