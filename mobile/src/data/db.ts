import * as SQLite from "expo-sqlite";

let opened: Promise<SQLite.SQLiteDatabase> | null = null;

/** Each entry upgrades the schema by one version. Add to the end, never edit an entry. */
const MIGRATIONS = [
  `
  CREATE TABLE queue (
    id TEXT PRIMARY KEY NOT NULL,
    position INTEGER NOT NULL,
    home TEXT NOT NULL,
    away TEXT NOT NULL,
    league TEXT,
    date TEXT,
    market TEXT NOT NULL,
    unsure INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE runs (
    id TEXT PRIMARY KEY NOT NULL,
    created_at TEXT NOT NULL,
    finished_at TEXT,
    status TEXT NOT NULL,
    error TEXT,
    options TEXT NOT NULL,
    progress TEXT NOT NULL,
    top_picks TEXT NOT NULL,
    notes TEXT NOT NULL
  );
  CREATE INDEX runs_by_date ON runs (created_at DESC);
  CREATE TABLE run_matches (
    run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    match_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    rank INTEGER,
    tier INTEGER,
    home TEXT NOT NULL,
    away TEXT NOT NULL,
    pick_label TEXT,
    probability REAL,
    score REAL,
    kickoff TEXT,
    outcome TEXT,
    report TEXT NOT NULL,
    PRIMARY KEY (run_id, match_id)
  );
  CREATE TABLE settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
  `,
];

export function db(): Promise<SQLite.SQLiteDatabase> {
  opened ??= (async () => {
    const d = await SQLite.openDatabaseAsync("edgepick.db");
    await d.execAsync("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    const row = await d.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
    for (let v = row?.user_version ?? 0; v < MIGRATIONS.length; v++) {
      await d.withTransactionAsync(async () => {
        await d.execAsync(MIGRATIONS[v]!);
        await d.execAsync(`PRAGMA user_version = ${v + 1}`);
      });
    }
    return d;
  })().catch((e) => {
    opened = null;
    throw e;
  });
  return opened;
}
