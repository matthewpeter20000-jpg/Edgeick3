import { marketCode, type PricedMarket } from "../../domain/markets.js";
import { median, removeMargin } from "../../model/odds.js";
import type { BookPrices } from "../../providers/types.js";

export interface MarketView {
  /** Margin-free probability by market code, median across books */
  consensus: Record<string, number>;
  sharp: Record<string, number>;
  soft: Record<string, number>;
  /** Median decimal price by market code */
  prices: Record<string, number>;
  books: number;
  sharpBooks: number;
}

/** Codes whose prices belong to one market, so the margin can be removed. */
function groups(prices: Record<string, number>): string[][] {
  const out: string[][] = [];
  if (prices.W1 && prices.X && prices.W2) out.push(["W1", "X", "W2"]);
  if (prices["BTTS-Y"] && prices["BTTS-N"]) out.push(["BTTS-Y", "BTTS-N"]);
  for (const code of Object.keys(prices)) {
    const total = /^O(\d+(?:\.\d+)?)$/.exec(code);
    if (total && prices[`U${total[1]}`]) out.push([code, `U${total[1]}`]);
    const spread = /^H1\(([+-]?\d+(?:\.\d+)?)\)$/.exec(code);
    if (spread) {
      const other = -Number(spread[1]);
      const opposite = `H2(${other > 0 ? `+${other}` : other || 0})`;
      if (prices[opposite]) out.push([code, opposite]);
    }
  }
  return out;
}

function noVig(books: BookPrices[]): Record<string, number> {
  const seen: Record<string, number[]> = {};
  for (const b of books) {
    for (const codes of groups(b.prices)) {
      const p = removeMargin(codes.map((c) => b.prices[c]!));
      p?.forEach((v, i) => (seen[codes[i]!] ??= []).push(v));
    }
  }
  const out: Record<string, number> = {};
  for (const [code, v] of Object.entries(seen)) out[code] = median(v)!;
  // Medians of three outcomes need not add up to one.
  if (out.W1 && out.X && out.W2) {
    const s = out.W1 + out.X + out.W2;
    out.W1 /= s;
    out.X /= s;
    out.W2 /= s;
    out["1X"] = out.W1 + out.X;
    out["X2"] = out.X + out.W2;
    out["12"] = out.W1 + out.W2;
  }
  return out;
}

export function readMarket(books: BookPrices[]): MarketView | null {
  const consensus = noVig(books);
  if (!Object.keys(consensus).length) return null;
  const all: Record<string, number[]> = {};
  for (const b of books) for (const [c, v] of Object.entries(b.prices)) (all[c] ??= []).push(v);
  const sharp = books.filter((b) => b.sharp);
  return {
    consensus,
    sharp: noVig(sharp),
    soft: noVig(books.filter((b) => !b.sharp)),
    prices: Object.fromEntries(Object.entries(all).map(([c, v]) => [c, median(v)!])),
    books: books.length,
    sharpBooks: sharp.length,
  };
}

export const probabilityFor = (p: Record<string, number>, m: PricedMarket): number | null =>
  p[marketCode(m)] ?? null;
