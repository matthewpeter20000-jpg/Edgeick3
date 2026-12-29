import assert from "node:assert/strict";
import { test } from "node:test";
import { flipMarket, marketCode, type PricedMarket } from "../src/domain/markets.js";
import { fitLambdas, outcome, price, scoreGrid } from "../src/model/goals.js";
import { removeMargin } from "../src/model/odds.js";
import { applyAdvocate, advocatePoints, composeScore, tierFor, WEIGHTS } from "../src/pipeline/scoring.js";
import { blend, suggestMarket } from "../src/sports/football/evaluate.js";
import { readMarket } from "../src/sports/football/market.js";

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} is not close to ${b}`);

test("the grid is a probability distribution and all markets agree with each other", () => {
  const g = scoreGrid({ home: 1.7, away: 1.05 });
  close(g.flat().reduce((a, b) => a + b, 0), 1);
  const p = (m: PricedMarket) => price(g, m).win;
  const h = p({ kind: "result", pick: "home" });
  const d = p({ kind: "result", pick: "draw" });
  const a = p({ kind: "result", pick: "away" });
  close(h + d + a, 1);
  close(p({ kind: "double_chance", pick: "1X" }), h + d);
  close(p({ kind: "total", side: "over", line: 2.5 }) + p({ kind: "total", side: "under", line: 2.5 }), 1);
  close(p({ kind: "btts", pick: "yes" }) + p({ kind: "btts", pick: "no" }), 1);
  // A half-goal head start is the double chance, and -0.5 is the plain win.
  close(p({ kind: "handicap", team: "home", line: 0.5 }), h + d);
  close(p({ kind: "handicap", team: "home", line: -0.5 }), h);
});

test("whole and quarter lines settle with a push share", () => {
  assert.deepEqual(outcome({ kind: "handicap", team: "home", line: -1 }, 2, 1), { win: 0, push: 1 });
  assert.deepEqual(outcome({ kind: "handicap", team: "away", line: 1.5 }, 2, 1), { win: 1, push: 0 });
  assert.deepEqual(outcome({ kind: "handicap", team: "home", line: -0.75 }, 1, 0), { win: 0.5, push: 0.5 });
  assert.deepEqual(outcome({ kind: "total", side: "over", line: 2.25 }, 1, 1), { win: 0, push: 0.5 });
});

test("the margin comes off and the favourite keeps more of it", () => {
  const p = removeMargin([1.5, 4.2, 7])!;
  close(p.reduce((a, b) => a + b, 0), 1);
  const plain = 1 / 1.5 / (1 / 1.5 + 1 / 4.2 + 1 / 7);
  assert.ok(p[0]! > plain);
  assert.equal(removeMargin([1.5, 4.2]), null, "prices from half a market are rejected");
  assert.equal(removeMargin([1, 2, 3]), null);
});

test("goal expectations can be recovered from prices", () => {
  const g = scoreGrid({ home: 1.85, away: 0.9 });
  const l = fitLambdas({
    home: price(g, { kind: "result", pick: "home" }).win,
    draw: price(g, { kind: "result", pick: "draw" }).win,
    away: price(g, { kind: "result", pick: "away" }).win,
    over25: price(g, { kind: "total", side: "over", line: 2.5 }).win,
  });
  close(l.home, 1.85, 0.02);
  close(l.away, 0.9, 0.02);
});

test("a single unconfirmed estimate is pulled toward an average match", () => {
  const b = blend(null, null, { home: 3, away: 0.3 })!;
  assert.ok(b.l.home < 3 && b.l.away > 0.3);
  close(blend({ home: 2, away: 1 }, null, null)!.l.home, 2);
});

test("auto-suggest avoids markets too short to be worth picking", () => {
  const l = { home: 2.4, away: 0.7 };
  const g = scoreGrid(l);
  const m = suggestMarket(g, [{ name: "x", weight: 1, l }], 1.18);
  assert.ok(1 / price(g, m).win >= 1.18, marketCode(m));
  assert.ok(price(g, m).win > 0.6);
});

test("sharp and soft books are separated and spreads are paired", () => {
  const v = readMarket([
    { book: "Pinnacle", sharp: true, prices: { W1: 2.1, X: 3.5, W2: 3.7, "H1(-0.5)": 2.1, "H2(+0.5)": 1.8 } },
    { book: "Soft", sharp: false, prices: { W1: 1.8, X: 3.6, W2: 4.5, "O2.5": 1.9, "U2.5": 1.9 } },
  ])!;
  assert.ok(v.soft.W1! > v.sharp.W1!);
  close(v.consensus.W1! + v.consensus.X! + v.consensus.W2!, 1);
  close(v.consensus["H1(-0.5)"]! + v.consensus["H2(+0.5)"]!, 1);
  close(v.consensus["O2.5"]!, 0.5, 1e-6);
});

test("home and away swap in every market that names a side", () => {
  assert.equal(marketCode(flipMarket({ kind: "result", pick: "home" })), "W2");
  assert.equal(marketCode(flipMarket({ kind: "double_chance", pick: "X2" })), "1X");
  assert.equal(marketCode(flipMarket({ kind: "handicap", team: "home", line: -1.5 })), "H2(-1.5)");
  assert.equal(marketCode(flipMarket({ kind: "total", side: "over", line: 2.5 })), "O2.5");
});

test("scores add up, thin data costs points and the advocate only subtracts", () => {
  close(Object.values(WEIGHTS).reduce((a, b) => a + b, 0), 1);
  const base = {
    probability: 0.75,
    stability: { value: 80, note: "" },
    clarity: { value: 80, note: "" },
    data: { value: 80, level: "High" as const, missing: 0 },
    market: { value: 90, note: "" },
  };
  const good = composeScore(base);
  const thin = composeScore({ ...base, data: { value: 30, level: "Low", missing: 9 } });
  assert.ok(good.total - thin.total > 15);
  assert.equal(advocatePoints(20, "hold"), 0);
  assert.ok(advocatePoints(20, "avoid") >= 12);
  assert.ok(advocatePoints(90, "downgrade") > advocatePoints(50, "downgrade"));
  const after = applyAdvocate(good, {
    howItLoses: "", traps: [], fragility: 80, verdict: "downgrade", pointsDeducted: advocatePoints(80, "downgrade"),
  });
  close(good.total - after.total, 15, 0.11);
});

test("tiers have ceilings a high score cannot pass", () => {
  assert.equal(tierFor(90, 0.8, "High", "hold"), 1);
  assert.equal(tierFor(90, 0.8, "Low", "hold"), 3);
  assert.equal(tierFor(90, 0.8, "High", "avoid"), 4);
  assert.equal(tierFor(90, 0.3, "High", null), 5);
});
