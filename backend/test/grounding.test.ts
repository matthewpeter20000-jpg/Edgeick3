import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { Grounding, numbersIn } from "../src/lib/grounding.js";
import { matchFixture, sameTeam } from "../src/lib/names.js";
import { annotate, toGeminiSchema } from "../src/providers/gemini.js";
import { applyResults } from "../src/sports/football/form.js";
import { emptyTeam } from "../src/sports/football/evidence.js";
import { statusAt } from "../src/sports/football/verify.js";
import { grounded } from "./support/fakeUpstream.js";

const research = annotate(
  grounded([
    { text: "- Müller, the Bäckerhof goalkeeper, is out for three weeks.", source: "news.example" },
    { text: "- Bäckerhof score 1.8 goals per match.", source: "stats.example" },
    { text: "- Bäckerhof have an xG of 2.4 per match." },
  ]),
  "S",
);

test("byte offsets from Gemini land after accented text, not inside it", () => {
  assert.match(research.text, /three weeks\.\[S1\]\n/);
  assert.match(research.text, /1\.8 goals per match\.\[S2\]\n/);
  assert.equal(research.sources.length, 2);
  assert.deepEqual(research.queries, ["test query"]);
});

test("claims survive only with a cited passage behind them", () => {
  const g = new Grounding([research]);
  assert.deepEqual(g.number({ value: 1.8, sourceIds: ["S2"] }), ["S2"]);
  assert.deepEqual(g.number({ value: 1.8, sourceIds: ["S1"] }), ["S2"], "a wrong citation is corrected");
  assert.deepEqual(g.number({ value: 2.4, sourceIds: ["S2"] }), [], "in the notes but not cited by anything");
  assert.deepEqual(g.number({ value: 1.95, sourceIds: ["S2"] }), [], "invented number");
  assert.deepEqual(g.person({ player: "Thomas Müller", sourceIds: ["S1"] }), ["S1"]);
  assert.deepEqual(g.person({ player: "Zed Phantom", sourceIds: ["S1"] }), []);
  assert.deepEqual(g.statement({ text: "Goalkeeper out for 3 weeks", sourceIds: ["S1"] }, []), ["S1"]);
  assert.deepEqual(g.statement({ text: "Goalkeeper out for 5 weeks", sourceIds: ["S1"] }, []), []);
  assert.deepEqual(g.statement({ text: "Out, replaced by Kowalski today", sourceIds: ["S1"] }, []), []);
  assert.deepEqual(g.statement({ text: "Goalkeeper out", sourceIds: ["S9"] }, []), [], "source does not exist");
  assert.equal(g.rejected, 6);
});

test("numbers are read from digits, decimal commas and words", () => {
  assert.deepEqual(numbersIn("three wins, 1,8 goals, 45%"), [3, 1.8, 45]);
});

test("team names match across spellings but not across clubs or squads", () => {
  assert.ok(sameTeam("Man Utd", "Manchester United FC"));
  assert.ok(sameTeam("PSG", "Paris Saint-Germain"));
  assert.ok(sameTeam("1. FC Köln", "Köln"));
  assert.ok(sameTeam("Bayern Munich", "FC Bayern München"));
  assert.ok(sameTeam("Brighton", "Brighton & Hove Albion"));
  assert.ok(!sameTeam("Manchester United", "Manchester City"));
  assert.ok(!sameTeam("Arsenal", "Arsenal Women"));
  assert.ok(!sameTeam("Arsenal", "Arsenal U21"));
  assert.ok(!sameTeam("Paris FC", "Paris Saint-Germain"));
  assert.ok(!sameTeam("Real Madrid", "Real Sociedad"));
  assert.ok(!sameTeam("AC Milan", "Inter Milan"));
});

test("a fixture listed the wrong way round is found and flagged", () => {
  const items = [{ home: "Chelsea FC", away: "Arsenal FC" }];
  assert.equal(matchFixture("Arsenal", "Chelsea", items, (x) => x)?.swapped, true);
  assert.equal(matchFixture("Chelsea", "Arsenal", items, (x) => x)?.swapped, false);
  assert.equal(matchFixture("Arsenal", "Fulham", items, (x) => x), null);
});

test("the clock decides whether a match is upcoming, live or finished", () => {
  const now = new Date("2026-12-28T20:00:00Z");
  assert.equal(statusAt("upcoming", "2026-12-28T21:00:00Z", true, now), "upcoming");
  assert.equal(statusAt("upcoming", "2026-12-28T19:30:00Z", true, now), "live");
  assert.equal(statusAt("upcoming", "2026-12-28T15:00:00Z", true, now), "finished");
  assert.equal(statusAt("postponed", "2026-12-28T15:00:00Z", true, now), "postponed");
  assert.equal(statusAt("upcoming", "2026-12-28T00:00:00Z", false, now), "upcoming");
});

test("form, venue splits and opponent weighting come from the results", () => {
  const t = emptyTeam();
  const opp = ["B", "C", "D", "E", "F", "G"];
  const rows = opp.map((o, i) =>
    i % 2 === 0
      ? { date: `2026-12-${20 - i}`, home: "A", away: o, homeGoals: 2, awayGoals: 0 }
      : { date: `2026-12-${20 - i}`, home: o, away: "A", homeGoals: 1, awayGoals: 1 },
  );
  applyResults(t, "A", "home", rows, { A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7 }, "AF");
  assert.equal(t.topics.last5!.value, "W D W D W (latest first)");
  assert.equal(t.metrics.goals_for!.value, 1.5);
  assert.equal(t.metrics.goals_against!.value, 0.5);
  assert.equal(t.metrics.clean_sheet_pct!.value, 50);
  assert.equal(t.topics.venue_form!.value, "W3 D0 L0 in last 3 at home");
  assert.equal(t.metrics.venue_goals_for, undefined, "three home games are too few for an average");
  assert.ok(t.adjustedPoints!.value > 60 && t.adjustedPoints!.value < 70);
});

test("schemas are reduced to the keywords Gemini documents", () => {
  const s = toGeminiSchema(
    z.toJSONSchema(
      z.object({ a: z.string().nullable(), b: z.enum(["x", "y"]), c: z.array(z.number().int()).max(3) }),
    ),
  ) as any;
  assert.equal(s.$schema, undefined);
  assert.deepEqual(s.properties.a.type, ["string", "null"]);
  assert.deepEqual(s.properties.b.enum, ["x", "y"]);
  assert.equal(s.properties.c.maxItems, 3);
});
