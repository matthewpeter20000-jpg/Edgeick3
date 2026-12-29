import assert from "node:assert/strict";
import { test } from "node:test";
import { kickoff } from "../src/lib/format";
import { marketCode } from "../src/lib/markets";
import { parseMarket, parseMatches, takeDate } from "../src/lib/parseMatches";
import { trackRecord } from "../src/lib/record";
import { readServerUrl } from "../src/lib/server";

const TODAY = new Date(2026, 11, 28, 12);
const one = (line: string) => {
  const { rows, unread } = parseMatches(line, TODAY);
  assert.equal(rows.length, 1, `${line} -> ${JSON.stringify({ rows, unread })}`);
  return rows[0]!;
};
const code = (text: string, home = "Arsenal", away = "Chelsea") => {
  const m = parseMarket(text, home, away);
  return m ? marketCode(m.market) : null;
};

test("lines as people paste them", () => {
  const cases: [string, string, string, string][] = [
    ["1. Arsenal vs Chelsea - W1", "Arsenal", "Chelsea", "W1"],
    ["Liverpool v Everton", "Liverpool", "Everton", "Auto"],
    ["PSG vs Lyon - Over 2.5", "PSG", "Lyon", "Over 2.5"],
    ["2) Paris Saint-Germain vs. Olympique Lyonnais | BTTS: No", "Paris Saint-Germain", "Olympique Lyonnais", "BTTS No"],
    ["Real Madrid – Barcelona", "Real Madrid", "Barcelona", "Auto"],
    ["Inter - Milan - 1X", "Inter", "Milan", "1X"],
    ["Napoli vs Roma Under 3.5", "Napoli", "Roma", "Under 3.5"],
    ["Schalke 04 vs 1. FC Köln - X2", "Schalke 04", "1. FC Köln", "X2"],
    ["⚽ Ajax vs PSV (Ajax -1.5)", "Ajax", "PSV", "Home -1.5"],
    ["Ajax vs PSV - PSV +1.5", "Ajax", "PSV", "Away +1.5"],
    ["Ajax vs PSV, Ajax over 1.5", "Ajax", "PSV", "Home over 1.5"],
    ["20:45 Celtic vs Rangers - Draw", "Celtic", "Rangers", "Draw"],
    ["Bayern Munich vs Borussia Dortmund - Bayern to win", "Bayern Munich", "Borussia Dortmund", "W1"],
    ["* Porto vs Benfica -> GG", "Porto", "Benfica", "BTTS Yes"],
  ];
  for (const [line, home, away, market] of cases) {
    const r = one(line);
    assert.deepEqual([r.home, r.away, marketCode(r.market)], [home, away, market], line);
  }
});

test("dates, leagues and headings", () => {
  const r = one("Premier League: Arsenal vs Chelsea - W1 - 2026-12-30");
  assert.equal(r.league, "Premier League");
  assert.equal(r.date, "2026-12-30");
  assert.equal(marketCode(r.market), "W1");
  assert.equal(one("Arsenal vs Chelsea tomorrow").date, "2026-12-29");
  assert.equal(one("30/12 Arsenal vs Chelsea").date, "2026-12-30");
  const january = takeDate("Arsenal vs Chelsea 02/01", TODAY);
  assert.equal(january.date, "2027-01-02");
  assert.equal(january.unsure, true, "02/01 could be read two ways");
  assert.equal(takeDate("31/02/2027", TODAY).date, undefined);
  assert.equal(one("Arsenal vs Chelsea (Premier League)").league, "Premier League");

  const list = parseMatches("Serie A:\nInter vs Milan\nRoma vs Lazio - 12\n\nGood luck everyone\n", TODAY);
  assert.deepEqual(list.rows.map((x) => x.league), ["Serie A", "Serie A"]);
  assert.equal(marketCode(list.rows[1]!.market), "12");
  assert.deepEqual(list.unread, ["Good luck everyone"]);
});

test("market spellings", () => {
  const same: Record<string, string[]> = {
    W1: ["1", "Home win", "Arsenal to win", "Arsenal"],
    W2: ["2", "away", "Chelsea win"],
    "1X": ["Double Chance 1X", "Home or draw", "Arsenal or draw", "1/X"],
    X2: ["Draw or away", "Chelsea or draw"],
    "Over 2.5": ["O2.5", "over 2,5 goals", "Total Over 2.5", "Over (2.5)", "Over 2.5 @ 1.85"],
    "Under 0.5": ["under 0.5"],
    "BTTS Yes": ["BTTS", "Both teams to score", "GG", "BTTS - Yes"],
    "BTTS No": ["NG", "Both teams to score: No"],
    "Home over 1.5": ["Home team over 1.5", "IT1 over 1.5", "Arsenal total over 1.5"],
    "Away over 0.5": ["T2 O0.5", "Chelsea over 0.5 goals"],
    "Home -1": ["H1 (-1.0)", "Arsenal -1"],
    "Away +1.5": ["Handicap away +1.5", "AH2 +1.5"],
  };
  for (const [want, texts] of Object.entries(same)) for (const t of texts) assert.equal(code(t), want, t);
  assert.equal(code("Over 2.3"), null, "not a real line");
  assert.equal(code("hello"), null);
  assert.equal(parseMarket("-1.5", "Arsenal", "Chelsea")!.unsure, true);
});

test("a shared word does not decide between two clubs", () => {
  assert.equal(code("Manchester to win", "Manchester United", "Manchester City"), null);
  assert.equal(code("Manchester City to win", "Manchester United", "Manchester City"), "W2");
});

test("server addresses", () => {
  assert.deepEqual(readServerUrl(" https://Edge.example.com/ "), { url: "https://edge.example.com" });
  assert.deepEqual(readServerUrl("edge.example.com"), { url: "https://edge.example.com" });
  assert.deepEqual(readServerUrl("192.168.1.20:8787"), { url: "http://192.168.1.20:8787" });
  assert.ok("error" in readServerUrl("http://edge.example.com"));
  assert.ok("error" in readServerUrl("http://192.168.1.20.evil.com"));
  assert.ok("error" in readServerUrl("not a url"));
});

test("date-only kickoffs keep their day in every time zone", () => {
  const text = kickoff({ kickoffUtc: "2026-12-30T00:00:00Z", kickoffTimeKnown: false }, TODAY);
  assert.match(text, /30/);
  assert.match(text, /time not verified/);
});

test("the track record leaves returned stakes out of the rate", () => {
  const r = trackRecord([
    { probability: 0.8, outcome: "won" },
    { probability: 0.6, outcome: "lost" },
    { probability: 0.7, outcome: "push" },
  ]);
  assert.equal(r.actual, 0.5);
  assert.ok(Math.abs(r.expected! - 0.7) < 1e-9);
  assert.equal(trackRecord([]).actual, null);
});
