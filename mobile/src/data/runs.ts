import type { Settled } from "../lib/record";
import type { MatchReport, Outcome, Run, RunOptions, RunProgress } from "../types";
import { db } from "./db";

interface RunRow {
  id: string;
  created_at: string;
  finished_at: string | null;
  status: Run["status"];
  error: string | null;
  options: string;
  progress: string;
  top_picks: string;
  notes: string;
}

export async function saveRun(run: Run): Promise<void> {
  const d = await db();
  await d.withTransactionAsync(async () => {
    await d.runAsync(
      `INSERT INTO runs (id, created_at, finished_at, status, error, options, progress, top_picks, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET finished_at = excluded.finished_at, status = excluded.status,
         error = excluded.error, progress = excluded.progress, top_picks = excluded.top_picks, notes = excluded.notes`,
      [
        run.id,
        run.createdAt,
        run.finishedAt,
        run.status,
        run.error,
        JSON.stringify(run.options),
        JSON.stringify(run.progress),
        JSON.stringify(run.topPicks),
        JSON.stringify(run.notes),
      ],
    );
    for (const [i, m] of run.matches.entries()) {
      // An outcome the user already entered survives a second save.
      await d.runAsync(
        `INSERT INTO run_matches (run_id, match_id, position, rank, tier, home, away, pick_label, probability, score, kickoff, report)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (run_id, match_id) DO UPDATE SET position = excluded.position, rank = excluded.rank,
           tier = excluded.tier, report = excluded.report`,
        [
          run.id,
          m.id,
          i,
          m.rank,
          m.tier,
          m.fixture?.home ?? m.input.home,
          m.fixture?.away ?? m.input.away,
          m.pick?.label ?? null,
          m.pick?.probability ?? null,
          m.score?.total ?? null,
          m.fixture?.kickoffUtc ?? null,
          JSON.stringify(m),
        ],
      );
    }
  });
}

export async function loadRun(id: string): Promise<Run | null> {
  const d = await db();
  const r = await d.getFirstAsync<RunRow>("SELECT * FROM runs WHERE id = ?", [id]);
  if (!r) return null;
  const matches = await d.getAllAsync<{ report: string }>(
    "SELECT report FROM run_matches WHERE run_id = ? ORDER BY position",
    [id],
  );
  return {
    id: r.id,
    sport: "football",
    createdAt: r.created_at,
    finishedAt: r.finished_at,
    status: r.status,
    error: r.error,
    options: JSON.parse(r.options) as RunOptions,
    progress: JSON.parse(r.progress) as RunProgress[],
    topPicks: JSON.parse(r.top_picks) as string[],
    notes: JSON.parse(r.notes) as string[],
    matches: matches.map((m) => JSON.parse(m.report) as MatchReport),
  };
}

export async function loadReport(runId: string, matchId: string): Promise<{ report: MatchReport; outcome: Outcome | null } | null> {
  const row = await (await db()).getFirstAsync<{ report: string; outcome: Outcome | null }>(
    "SELECT report, outcome FROM run_matches WHERE run_id = ? AND match_id = ?",
    [runId, matchId],
  );
  return row && { report: JSON.parse(row.report) as MatchReport, outcome: row.outcome };
}

export async function setOutcome(runId: string, matchId: string, outcome: Outcome | null): Promise<void> {
  await (await db()).runAsync("UPDATE run_matches SET outcome = ? WHERE run_id = ? AND match_id = ?", [
    outcome,
    runId,
    matchId,
  ]);
}

export interface RunSummary {
  id: string;
  createdAt: string;
  status: Run["status"];
  total: number;
  best: { home: string; away: string; label: string; probability: number } | null;
  picks: { rank: number; outcome: Outcome | null }[];
}

export async function listRuns(): Promise<RunSummary[]> {
  const d = await db();
  const runs = await d.getAllAsync<RunRow>("SELECT * FROM runs ORDER BY created_at DESC LIMIT 200");
  const picks = await d.getAllAsync<{
    run_id: string;
    rank: number;
    home: string;
    away: string;
    pick_label: string;
    probability: number;
    outcome: Outcome | null;
  }>("SELECT run_id, rank, home, away, pick_label, probability, outcome FROM run_matches WHERE rank IS NOT NULL ORDER BY rank");
  return runs.map((r) => {
    const mine = picks.filter((p) => p.run_id === r.id);
    const first = mine.find((p) => p.rank === 1);
    return {
      id: r.id,
      createdAt: r.created_at,
      status: r.status,
      total: (JSON.parse(r.progress) as RunProgress[]).length,
      best: first
        ? { home: first.home, away: first.away, label: first.pick_label, probability: first.probability }
        : null,
      picks: mine.map((p) => ({ rank: p.rank, outcome: p.outcome })),
    };
  });
}

/** Top-three picks the user has marked with a result. */
export async function settledPicks(): Promise<Settled[]> {
  return (await db()).getAllAsync<Settled>(
    "SELECT probability, outcome FROM run_matches WHERE rank IS NOT NULL AND outcome IS NOT NULL",
  );
}

export async function deleteRun(id: string): Promise<void> {
  await (await db()).runAsync("DELETE FROM runs WHERE id = ?", [id]);
}
