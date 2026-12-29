import type { Market, QueueItem } from "../types";
import { db } from "./db";

interface Row {
  id: string;
  home: string;
  away: string;
  league: string | null;
  date: string | null;
  market: string;
  unsure: number;
}

export async function loadQueue(): Promise<QueueItem[]> {
  const rows = await (await db()).getAllAsync<Row>("SELECT * FROM queue ORDER BY position");
  return rows.map((r) => ({
    id: r.id,
    home: r.home,
    away: r.away,
    league: r.league ?? undefined,
    date: r.date ?? undefined,
    market: JSON.parse(r.market) as Market,
    unsure: r.unsure === 1,
  }));
}

export async function saveQueue(items: QueueItem[]): Promise<void> {
  const d = await db();
  await d.withTransactionAsync(async () => {
    await d.runAsync("DELETE FROM queue");
    for (const [i, m] of items.entries()) {
      await d.runAsync(
        "INSERT INTO queue (id, position, home, away, league, date, market, unsure) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [m.id, i, m.home, m.away, m.league ?? null, m.date ?? null, JSON.stringify(m.market), m.unsure ? 1 : 0],
      );
    }
  });
}
