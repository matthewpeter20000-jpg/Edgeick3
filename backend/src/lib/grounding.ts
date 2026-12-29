import type { Source } from "../domain/types.js";
import { normalise } from "./names.js";
import type { Research } from "../providers/gemini.js";

/**
 * The code-level check behind "never invent".
 *
 * A language model turns cited research text into fields. It can still slip in something the
 * research never said, so every field is checked against the exact passages Google cited.
 * A number, name or statement that is not in a cited passage becomes "Not verified".
 */
export interface Claim {
  sourceIds: string[];
}

const WORDS: Record<string, string> = {
  one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8",
  nine: "9", ten: "10", first: "1", second: "2", third: "3", fourth: "4", fifth: "5", sixth: "6",
  seventh: "7", eighth: "8", ninth: "9", tenth: "10",
};

export function numbersIn(text: string): number[] {
  const digits = text.toLowerCase().replace(/\b[a-z]+\b/g, (w) => WORDS[w] ?? w);
  return [...digits.matchAll(/\d+(?:[.,]\d{1,3})?/g)].map((m) => Number(m[0].replace(",", ".")));
}

const words = (text: string): Set<string> =>
  new Set(
    text
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean),
  );

interface Passage {
  sourceId: string;
  numbers: number[];
  words: Set<string>;
}

export class Grounding {
  private readonly passages: Passage[];
  private readonly known: Set<string>;
  readonly sources: Source[];
  rejected = 0;

  constructor(research: Research[]) {
    this.sources = research.flatMap((r) => r.sources);
    this.known = new Set(this.sources.map((s) => s.id));
    this.passages = research.flatMap((r) =>
      r.passages.map((p) => ({
        sourceId: p.sourceId,
        numbers: numbersIn(p.text),
        words: words(p.text),
      })),
    );
  }

  /** Sources whose cited passage satisfies `test`, preferring the ones the model named. */
  private support(claim: Claim, test: (p: Passage) => boolean): string[] {
    const hits = [...new Set(this.passages.filter(test).map((p) => p.sourceId))];
    const named = hits.filter((id) => claim.sourceIds.includes(id));
    const out = (named.length ? named : hits).slice(0, 4);
    if (!out.length) this.rejected++;
    return out;
  }

  number(claim: Claim & { value: number }): string[] {
    return this.support(claim, (p) => p.numbers.some((n) => Math.abs(n - claim.value) < 1e-6));
  }

  /** A person counts as supported when their surname stands in a cited passage. */
  person(claim: Claim & { player: string }): string[] {
    const parts = [...words(claim.player)].filter((w) => w.length > 1);
    const surname = parts.at(-1);
    if (!surname) return [];
    return this.support(claim, (p) => p.words.has(surname));
  }

  /**
   * A statement must cite a source that exists, and each number and proper name in it must
   * appear in a cited passage. Wording is free; facts are not.
   */
  statement(claim: Claim & { text: string }, teams: string[]): string[] {
    const ids = [...new Set(claim.sourceIds)].filter((id) => this.known.has(id));
    if (!ids.length) {
      this.rejected++;
      return [];
    }
    const pool = this.passages.filter((p) => ids.includes(p.sourceId));
    const numbers = numbersIn(claim.text);
    const teamWords = new Set(teams.flatMap((t) => [...words(t), ...normalise(t).split(" ")]));
    const names = [...claim.text.matchAll(/(?<=[a-z,;)] )\p{Lu}[\p{L}'-]{3,}/gu)]
      .flatMap((m) => [...words(m[0])])
      .filter((w) => w.length > 3 && !teamWords.has(w));
    const ok =
      numbers.every((n) => pool.some((p) => p.numbers.some((x) => Math.abs(x - n) < 1e-6))) &&
      names.every((n) => pool.some((p) => p.words.has(n)));
    if (!ok) {
      this.rejected++;
      return [];
    }
    return ids.slice(0, 4);
  }
}
