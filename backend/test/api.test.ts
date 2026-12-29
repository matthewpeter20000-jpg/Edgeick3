import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import type { MatchReport, Run } from "../src/domain/types.js";
import { fake, geminiHandler, structured, type FakeMatch, type Handler } from "./support/fakeUpstream.js";
import { apiFootballHandler, footballDataHandler, oddsApiHandler } from "./support/providers.js";

const NOW = new Date("2026-12-28T12:00:00Z");
const TOKEN = "test-token-0123456789";
const cleanup: (() => Promise<unknown>)[] = [];
after(async () => {
  for (const c of cleanup.reverse()) await c();
});

async function start(gemini: Handler, env: Record<string, string> = {}, now: () => Date = () => NOW) {
  const g = await fake(gemini);
  const dir = await mkdtemp(path.join(tmpdir(), "edgepick-"));
  const config = loadConfig({
    GEMINI_API_KEY: "SECRET-GEMINI",
    GEMINI_BASE_URL: g.url,
    APP_ACCESS_TOKEN: TOKEN,
    DATA_DIR: dir,
    RETRY_BASE_DELAY_MS: "5",
    RATE_LIMIT_PER_MINUTE: "5000",
    RUNS_PER_HOUR: "100",
    ...env,
  });
  const { app, runner } = createApp(config, now);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cleanup.push(g.close, () => new Promise((r) => { server.closeAllConnections(); server.close(r); }), () => rm(dir, { recursive: true, force: true }));
  const call = async (method: string, url: string, body?: unknown, token = TOKEN) => {
    const res = await fetch(base + url, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, json: text ? JSON.parse(text) : null };
  };
  const analyse = async (matches: unknown[], options = {}): Promise<Run> => {
    const made = await call("POST", "/v1/runs", { matches, options });
    assert.equal(made.status, 202, made.text);
    for (let i = 0; i < 1000; i++) {
      const r = await call("GET", `/v1/runs/${made.json.id}`);
      if (r.json.status !== "running") return r.json;
      await new Promise((d) => setTimeout(d, 10));
    }
    throw new Error("run never ended");
  };
  return { g, call, analyse, runner, dir };
}

const SLATE: FakeMatch[] = [
  { home: "Northgate Rovers", away: "Harbour City", inHours: 30, odds: [1.4, 4.8, 8, 1.7, 2.15], goals: { hf: 2.3, ha: 0.7, af: 0.8, aa: 1.9 }, analyst: [2.2, 0.7], fragility: 20 },
  { home: "Eastvale", away: "Quarry Town", inHours: 31, odds: [1.62, 4, 5.4, 1.8, 2], goals: { hf: 1.9, ha: 0.9, af: 1, aa: 1.7 }, analyst: [1.9, 0.9], fragility: 30 },
  { home: "Millbrook", away: "Stonebridge", inHours: 32, odds: [1.75, 3.7, 4.8, 1.95, 1.85], goals: { hf: 1.7, ha: 1, af: 1.1, aa: 1.6 }, analyst: [1.7, 1], fragility: 35 },
  { home: "Lakeside", away: "Fenwick", inHours: 33, odds: [2.7, 3.2, 2.7, 2.1, 1.75], analyst: [1.2, 1.2], fragility: 60, verdict: "downgrade", derby: true },
  { home: "Oldmoor", away: "Tarnholm", inHours: 34, obscure: true, competition: "Regional Division Nine" },
  { home: "Ghostton", away: "Nowhere", inHours: 30, unknown: true },
  { home: "Pastwick", away: "Bygone", inHours: -48 },
];
const w1 = { kind: "result", pick: "home" };
const queue = SLATE.map((m, i) => ({ id: `m${i}`, home: m.home, away: m.away, market: w1 }));
const find = (run: Run, id: string): MatchReport => run.matches.find((m) => m.id === id)!;

test("a full queue is verified, researched, challenged and ranked", async () => {
  const s = await start(geminiHandler(SLATE, () => NOW));
  const run = await s.analyse(queue);
  assert.equal(run.status, "complete", run.error ?? "");
  assert.deepEqual(run.topPicks, ["m0", "m1", "m2"]);
  const best = find(run, "m0");
  assert.equal(best.rank, 1);
  assert.equal(best.pick!.code, "W1");
  assert.ok(best.pick!.probability > 0.65 && best.pick!.probability < 0.85, String(best.pick!.probability));
  assert.ok(best.pick!.marketProbability! > 0.6);
  assert.ok(best.devilsAdvocate!.howItLoses.length > 10);
  assert.equal(best.scoreGrid!.length, 6);
  assert.equal(best.winGrid![2]![1], 1);
  assert.equal(best.winGrid![1]![1], 0);

  // Every podium match was challenged.
  for (const id of run.topPicks) assert.ok(find(run, id).devilsAdvocate);

  // Skips carry a reason.
  assert.match(find(run, "m5").reason!, /No source confirms/);
  assert.match(find(run, "m6").reason!, /Already played/);
  assert.match(find(run, "m4").reason!, /Too little could be verified/);
  assert.equal(find(run, "m4").pick, null);

  // Invented claims never reach the report.
  const text = JSON.stringify(run);
  assert.ok(!text.includes("Phantom"), "invented player");
  assert.ok(!text.includes("9.99"), "invented number in a reason");
  const xg = best.dossier.find((d) => d.id === "metrics")!.rows.find((r) => r.label === "xG per match")!;
  assert.equal(xg.home!.text, "Not verified");
  assert.ok(best.confidence!.notes.some((n) => /dropped because no cited page/.test(n)));

  // Everything marked as verified points at a listed source.
  for (const m of run.matches) {
    const ids = new Set(m.sources.map((x) => x.id));
    for (const row of m.dossier.flatMap((d) => d.rows)) {
      for (const c of [row.home, row.away, row.both]) {
        for (const id of c?.sourceIds ?? []) assert.ok(ids.has(id), `${id} missing in ${m.id}`);
      }
    }
  }

  // Search and structured output never share a request.
  assert.ok(s.g.calls.length > 20);
  for (const c of s.g.calls) {
    assert.ok(!(c.body.tools && c.body.response_format), "mixed request");
    assert.equal(c.body.store, false);
    if (c.body.tools) assert.deepEqual(c.body.tools, [{ type: "google_search" }]);
  }
  assert.ok(!text.includes("SECRET-GEMINI"));

  // The same queue again is served from the cache.
  const before = s.g.calls.length;
  const again = await s.analyse(queue.slice(0, 3));
  assert.deepEqual(again.topPicks, ["m0", "m1", "m2"]);
  assert.equal(s.g.calls.length, before, "no new upstream calls");
  const fresh = await s.analyse(queue.slice(0, 1), { forceRefresh: true });
  assert.equal(fresh.status, "complete");
  assert.ok(s.g.calls.length > before);
});

test("home and away are corrected and the pick follows the team", async () => {
  const s = await start(geminiHandler(SLATE, () => NOW));
  const run = await s.analyse([{ id: "a", home: "Harbour City", away: "Northgate Rovers", market: { kind: "result", pick: "away" } }]);
  const m = find(run, "a");
  assert.equal(m.fixture!.home, "Northgate Rovers");
  assert.equal(m.pick!.code, "W1");
  assert.ok(m.warnings.some((w) => /home and away were switched/.test(w)));
});

test("one fixture gives one pick unless same-match picks are allowed", async () => {
  const s = await start(geminiHandler(SLATE, () => NOW));
  const twice = [
    { id: "a", home: "Northgate Rovers", away: "Harbour City", market: w1 },
    { id: "b", home: "Northgate Rovers", away: "Harbour City", market: { kind: "total", side: "over", line: 1.5 } },
    { id: "c", home: "Northgate Rovers", away: "Harbour City", market: w1 },
  ];
  assert.equal((await s.analyse(twice)).topPicks.length, 1);
  const research = s.g.calls.filter((c) => c.body.tools).length;
  assert.equal(research, 4, "one fixture is researched once however often it is queued");
  assert.equal((await s.analyse(twice, { allowSameMatchPicks: true })).topPicks.length, 2);
});

test("a downgraded leader falls and its replacement is challenged too", async () => {
  const many: FakeMatch[] = Array.from({ length: 10 }, (_, i) => ({
    home: `Alpha${"abcdefghij"[i]}ton`, away: `Beta${"abcdefghij"[i]}ham`, inHours: 40,
    odds: [1.4 + i * 0.02, 4.8, 8, 1.7, 2.15] as [number, number, number, number, number],
    goals: { hf: 2.2, ha: 0.8, af: 0.8, aa: 1.8 }, analyst: [2.1, 0.8] as [number, number],
    fragility: i < 8 ? 95 : 10, verdict: i < 8 ? ("avoid" as const) : ("hold" as const),
  }));
  const s = await start(geminiHandler(many, () => NOW));
  const run = await s.analyse(many.map((m, i) => ({ id: `n${i}`, home: m.home, away: m.away, market: w1 })));
  assert.deepEqual(run.topPicks.slice(0, 2).sort(), ["n8", "n9"]);
  for (const id of run.topPicks) assert.ok(find(run, id).devilsAdvocate, `${id} was not challenged`);
  assert.equal(find(run, "n0").tier, 4);
});

test("auto-suggest picks a market and marks it as its own choice", async () => {
  const s = await start(geminiHandler(SLATE, () => NOW));
  const m = find(await s.analyse([{ id: "a", home: "Eastvale", away: "Quarry Town" }]), "a");
  assert.equal(m.pick!.autoSuggested, true);
  assert.ok(m.pick!.fairOdds >= 1.18);
  assert.ok(m.alternatives.length >= 2);
  assert.ok(!m.alternatives.some((a) => a.code === m.pick!.code));
});

test("structured providers lead, the web fills gaps, and odds movement is tracked", async () => {
  const m = SLATE[0]!;
  let clock = NOW;
  let odds: [number, number, number] = [1.42, 4.8, 8.2];
  const af = await fake(apiFootballHandler(m, () => NOW));
  const oa = await fake(oddsApiHandler(m, () => NOW, () => odds));
  cleanup.push(af.close, oa.close);
  const s = await start(geminiHandler([{ ...m, injuries: [{ team: "away", player: "Adam Striker", role: "striker" }] }], () => NOW), {
    API_FOOTBALL_KEY: "SECRET-AF", API_FOOTBALL_BASE_URL: af.url,
    ODDS_API_KEY: "SECRET-OA", ODDS_API_BASE_URL: oa.url,
  }, () => clock);
  const q = [{ id: "a", home: m.home, away: m.away, market: w1 }];
  const run = await s.analyse(q);
  const r = find(run, "a");
  assert.equal(r.status, "ranked", r.reason ?? "");
  assert.equal(r.fixture!.verifiedBy, "api-football");
  assert.deepEqual(r.expectedGoals!.basis, ["bookmaker prices", "scoring averages", "research analyst"]);
  const row = (sec: string, label: string) => r.dossier.find((d) => d.id === sec)!.rows.find((x) => x.label === label)!;
  assert.equal(row("form", "Last 5").home!.text, "W W W W W (latest first)");
  assert.deepEqual(row("form", "Last 5").home!.sourceIds, ["AF"]);
  assert.match(row("form", "League position").home!.text, /^1st of 14/);
  assert.equal(row("context", "Days since last match").home!.text, "6");
  // API entry "A. Striker" and web entry "Adam Striker" are one absence with both sources.
  assert.equal(row("squad", "Absences and doubts").away!.text.split("\n").length, 1);
  assert.match(row("squad", "Absences and doubts").away!.text, /High impact/);
  assert.deepEqual(row("squad", "Absences and doubts").away!.sourceIds, ["AF", "N1"]);
  assert.ok(!s.g.calls.some((c) => JSON.stringify(c.body).includes("Find published betting odds")), "odds came from the API");
  assert.ok(!oa.calls.some((c) => c.url.includes("SECRET")), "key is sent as a header");
  assert.ok(!JSON.stringify(run).includes("SECRET"));

  clock = new Date(NOW.getTime() + 3 * 3_600_000);
  odds = [1.75, 3.9, 5];
  const later = find(await s.analyse(q, { forceRefresh: true }), "a");
  assert.ok(later.warnings.some((w) => /drifted against this pick/.test(w)), later.warnings.join("|"));
  assert.ok(later.score!.total < r.score!.total);
});

test("football-data.org supplies form, table and head-to-head", async () => {
  const fd = await fake(footballDataHandler(SLATE[1]!, () => NOW));
  cleanup.push(fd.close);
  const s = await start(geminiHandler(SLATE, () => NOW), { FOOTBALL_DATA_KEY: "SECRET-FD", FOOTBALL_DATA_BASE_URL: fd.url });
  const r = find(await s.analyse([{ ...queue[1], home: "Eastvale" }]), "m1");
  assert.equal(r.fixture!.verifiedBy, "football-data");
  assert.equal(r.fixture!.home, "Eastvale FC");
  const form = r.dossier.find((d) => d.id === "form")!.rows;
  assert.deepEqual(form[0]!.home!.sourceIds, ["FD"]);
  assert.match(form.find((x) => x.label === "League position")!.away!.text, /^2nd of 2/);
  assert.match(r.dossier.find((d) => d.id === "h2h")!.rows[0]!.both!.text, /Eastvale FC 1-0 Quarry Town/);
  assert.ok(r.pick!.bookOdds, "odds were filled from the web");
});

test("cancelling one run does not break another that shares its research", async () => {
  const s = await start(geminiHandler(SLATE, () => NOW));
  const a = await s.call("POST", "/v1/runs", { matches: queue.slice(0, 1) });
  const b = s.analyse(queue.slice(0, 1));
  await s.call("DELETE", `/v1/runs/${a.json.id}`);
  assert.equal((await b).status, "complete");
});

test("a spent provider quota falls back to web research and says so", async () => {
  const af = await fake(apiFootballHandler(SLATE[0]!, () => NOW, { quota: true }));
  cleanup.push(af.close);
  const s = await start(geminiHandler(SLATE, () => NOW), { API_FOOTBALL_KEY: "k", API_FOOTBALL_BASE_URL: af.url });
  const r = find(await s.analyse([queue[0]]), "m0");
  assert.equal(r.status, "ranked");
  assert.equal(r.fixture!.verifiedBy, "web");
  assert.ok(r.warnings.some((w) => /API-Football could not be used/.test(w)));
});

test("rate limits are retried, bad JSON is re-prompted once, bad schemas are described in words", async () => {
  const real = geminiHandler(SLATE, () => NOW);
  let limited = 0;
  let broken = 0;
  let schema = 0;
  const s = await start((c) => {
    if (limited++ < 2) return { status: 429, headers: { "retry-after": "0" }, json: { error: { message: "slow down" } } };
    const text = JSON.stringify(c.body.input);
    if (text.includes("Extract the one match") && broken++ === 0) return { json: structured({ found: "maybe" }) };
    if (text.includes("- metrics: per-match") && c.body.response_format.schema) {
      schema++;
      return { status: 400, json: { error: { message: "schema too complex" } } };
    }
    return real(c);
  });
  const r = find(await s.analyse([queue[0]]), "m0");
  assert.equal(r.status, "ranked", r.reason ?? "");
  assert.equal(schema, 1);
  const retried = s.g.calls.filter((c) => JSON.stringify(c.body.input).includes("previous reply was rejected"));
  assert.equal(retried.length, 1);
  assert.equal(r.dossier.find((d) => d.id === "form")!.rows[0]!.home!.text, "W W L W W");
});

test("a rejected API key fails the run with the reason and leaks nothing", async () => {
  const s = await start(() => ({ status: 403, json: { error: { message: "API key not valid" } } }));
  const run = await s.analyse(queue.slice(0, 2));
  assert.equal(run.status, "failed");
  assert.match(run.error!, /API key not valid/);
  assert.equal(s.g.calls.length, 2, "a 403 is not retried");
});

test("screenshots become rows and bad files are refused", async () => {
  const s = await start(geminiHandler(SLATE, () => NOW));
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64");
  const r = await s.call("POST", "/v1/ocr", { images: [{ mimeType: "image/png", data: png }] });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.rows.length, 2);
  assert.equal(r.json.rows[1].unclear, true);
  const sent = s.g.calls[0]!.body.input;
  assert.equal(sent[1].type, "image");
  assert.equal(sent[1].mime_type, "image/png");
  const bad = await s.call("POST", "/v1/ocr", { images: [{ mimeType: "image/png", data: Buffer.from("<html>nope</html>").toString("base64") }] });
  assert.equal(bad.status, 400);
});

test("requests are authenticated, validated and rate limited", async () => {
  const s = await start(geminiHandler(SLATE, () => NOW), { RUNS_PER_HOUR: "1" });
  assert.equal((await s.call("GET", "/v1/status", undefined, "wrong")).status, 401);
  assert.equal((await s.call("GET", "/health", undefined, "wrong")).status, 200);
  const status = await s.call("GET", "/v1/status");
  assert.deepEqual(status.json.providers, { gemini: true, apiFootball: false, footballData: false, oddsApi: false });
  const bad = async (body: unknown, pattern: RegExp) => {
    const r = await s.call("POST", "/v1/runs", body);
    assert.equal(r.status, 400, r.text);
    assert.match(r.json.error.message, pattern);
  };
  await bad({ matches: [] }, /at least one match/);
  await bad({ matches: Array.from({ length: 26 }, (_, i) => ({ id: `${i}`, home: "Aa", away: "Bb" })) }, /up to 25/);
  await bad({ matches: [{ id: "1", home: "Aa", away: "Bb", market: { kind: "total", side: "over", line: 2.3 } }] }, /0\.25/);
  await bad({ matches: [{ id: "1", home: "Aa", away: "Bb" }, { id: "1", home: "Cc", away: "Dd" }] }, /unique/);
  await bad({ matches: [{ id: "1", home: "Aa", away: "Bb" }], options: { timeZone: "Mars/Base" } }, /time zone/);
  assert.equal((await s.call("GET", "/v1/runs/../../etc")).status, 404);
  // Rejected requests did not use up the single hourly run.
  await s.analyse([queue[0]]);
  const over = await s.call("POST", "/v1/runs", { matches: [queue[0]] });
  assert.equal(over.status, 429);
  assert.ok(Number(over.headers.get("retry-after")) > 0);
});

test("a run can be cancelled, and one cut off by a restart is reported", async () => {
  const real = geminiHandler(SLATE, () => NOW);
  const s = await start(real);
  const made = await s.call("POST", "/v1/runs", { matches: queue });
  assert.deepEqual(made.json.matches, []);
  assert.equal((await s.call("DELETE", `/v1/runs/${made.json.id}`)).status, 204);
  let run: Run;
  do {
    await new Promise((r) => setTimeout(r, 10));
    run = (await s.call("GET", `/v1/runs/${made.json.id}`)).json;
  } while (run.status === "running");
  assert.equal(run.status, "cancelled");

  const { JsonStore } = await import("../src/lib/store.js");
  const store = new JsonStore(path.join(s.dir, "runs"));
  await store.write("lost", { ...run, id: "lost", status: "running", createdAt: new Date().toISOString() });
  await s.runner.recover();
  assert.match((await store.read<Run>("lost"))!.error!, /restarted/);
});

test("service checks report each provider honestly", async () => {
  const s = await start((c) =>
    c.body.tools ? { json: structured("no citations here") } : { json: structured({ ok: true }) },
  );
  const { checks } = (await s.call("POST", "/v1/checks")).json;
  const state = Object.fromEntries(checks.map((c: any) => [c.name, c.state]));
  assert.equal(state["Gemini web search"], "error", "an answer without citations is a failure");
  assert.equal(state["Gemini structured output"], "ok");
  assert.equal(state["API-Football"], "off");
});
