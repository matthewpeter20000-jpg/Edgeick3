import type { PricedMarket } from "../domain/markets.js";

/**
 * One score grid prices every market, so the picks for a match can never contradict each other
 * (for example "home win 70%" next to "home or draw 65%").
 *
 * Goals are Poisson with the Dixon-Coles low-score correction, which lifts 0-0 and 1-1
 * slightly compared with two independent Poisson teams.
 */
export const MAX_GOALS = 10;
const RHO = -0.06;

export type Grid = number[][];
export interface Lambdas {
  home: number;
  away: number;
}

function poisson(lambda: number): number[] {
  const out = [Math.exp(-lambda)];
  for (let k = 1; k <= MAX_GOALS; k++) out.push((out[k - 1]! * lambda) / k);
  return out;
}

export function scoreGrid({ home, away }: Lambdas): Grid {
  const h = poisson(home);
  const a = poisson(away);
  const grid = h.map((ph) => a.map((pa) => ph * pa));
  grid[0]![0]! *= 1 - home * away * RHO;
  grid[0]![1]! *= 1 + home * RHO;
  grid[1]![0]! *= 1 + away * RHO;
  grid[1]![1]! *= 1 - RHO;
  let sum = 0;
  for (const row of grid) for (const p of row) sum += p;
  return grid.map((row) => row.map((p) => p / sum));
}

/** Share of the stake that wins and is returned at a given margin over the line. */
function settle(margin: number): { win: number; push: number } {
  // Quarter lines are half the stake on each neighbouring line.
  if (!Number.isInteger(margin * 2)) {
    const lo = settle(margin - 0.25);
    const hi = settle(margin + 0.25);
    return { win: (lo.win + hi.win) / 2, push: (lo.push + hi.push) / 2 };
  }
  if (margin > 0) return { win: 1, push: 0 };
  if (margin === 0) return { win: 0, push: 1 };
  return { win: 0, push: 0 };
}

const bool = (b: boolean) => ({ win: b ? 1 : 0, push: 0 });

export function outcome(m: PricedMarket, hg: number, ag: number): { win: number; push: number } {
  switch (m.kind) {
    case "result":
      return bool(m.pick === "home" ? hg > ag : m.pick === "away" ? ag > hg : hg === ag);
    case "double_chance":
      return bool(m.pick === "1X" ? hg >= ag : m.pick === "X2" ? ag >= hg : hg !== ag);
    case "btts":
      return bool((hg > 0 && ag > 0) === (m.pick === "yes"));
    case "total":
      return settle(m.side === "over" ? hg + ag - m.line : m.line - hg - ag);
    case "team_total": {
      const g = m.team === "home" ? hg : ag;
      return settle(m.side === "over" ? g - m.line : m.line - g);
    }
    case "handicap":
      return settle((m.team === "home" ? hg - ag : ag - hg) + m.line);
  }
}

export function price(grid: Grid, m: PricedMarket): { win: number; push: number } {
  let win = 0;
  let push = 0;
  for (let h = 0; h <= MAX_GOALS; h++) {
    for (let a = 0; a <= MAX_GOALS; a++) {
      const p = grid[h]![a]!;
      const o = outcome(m, h, a);
      win += p * o.win;
      push += p * o.push;
    }
  }
  return { win, push };
}

export interface MarketTargets {
  home: number;
  draw: number;
  away: number;
  over25?: number | null;
}

/** Find the goal expectations whose grid reproduces the bookmakers' margin-free prices. */
export function fitLambdas(t: MarketTargets): Lambdas {
  const error = (l: Lambdas) => {
    const g = scoreGrid(l);
    const h = price(g, { kind: "result", pick: "home" }).win;
    const d = price(g, { kind: "result", pick: "draw" }).win;
    let e = (h - t.home) ** 2 + (d - t.draw) ** 2 + (1 - h - d - t.away) ** 2;
    if (t.over25 != null) {
      e += (price(g, { kind: "total", side: "over", line: 2.5 }).win - t.over25) ** 2;
    }
    return e;
  };
  let best: Lambdas = { home: 1.4, away: 1.1 };
  let bestErr = error(best);
  let span = 2.4;
  let step = 0.2;
  let centre: Lambdas = { home: 2.5, away: 2.5 };
  for (let pass = 0; pass < 4; pass++) {
    for (let h = centre.home - span; h <= centre.home + span + 1e-9; h += step) {
      for (let a = centre.away - span; a <= centre.away + span + 1e-9; a += step) {
        if (h < 0.05 || a < 0.05) continue;
        const e = error({ home: h, away: a });
        if (e < bestErr) {
          bestErr = e;
          best = { home: h, away: a };
        }
      }
    }
    centre = best;
    span = step;
    step /= 5;
  }
  return best;
}
