/** Team-name matching between what people type and what data providers call the club. */

const NOISE = new Set([
  "fc", "cf", "afc", "sc", "ac", "as", "ss", "ssc", "cd", "ud", "rc", "rcd", "sv", "vfl", "vfb",
  "tsg", "fsv", "bv", "bsc", "fk", "nk", "sk", "if", "bk", "ff", "club", "de", "the", "1",
]);

const ALIASES: Record<string, string> = {
  "man utd": "manchester united",
  "man united": "manchester united",
  "man city": "manchester city",
  spurs: "tottenham hotspur",
  tottenham: "tottenham hotspur",
  wolves: "wolverhampton wanderers",
  psg: "paris saint germain",
  "paris sg": "paris saint germain",
  barca: "barcelona",
  atletico: "atletico madrid",
  athletic: "athletic bilbao",
  inter: "internazionale milano",
  "inter milan": "internazionale milano",
  juve: "juventus",
  bayern: "bayern munchen",
  "bayern munich": "bayern munchen",
  bvb: "borussia dortmund",
  dortmund: "borussia dortmund",
  gladbach: "borussia monchengladbach",
  leverkusen: "bayer leverkusen",
  "nottm forest": "nottingham forest",
  forest: "nottingham forest",
  newcastle: "newcastle united",
  "west ham": "west ham united",
  brighton: "brighton hove albion",
  leeds: "leeds united",
  leicester: "leicester city",
  "sporting cp": "sporting clube portugal",
  "sporting lisbon": "sporting clube portugal",
};

/** Words shared by several clubs. On their own they never identify one. */
const GENERIC = new Set([
  "united", "city", "town", "real", "athletic", "sporting", "rovers", "county", "wanderers",
  "albion", "racing", "union", "dynamo", "dinamo", "deportivo", "manchester", "sheffield",
  "bristol", "madrid", "paris", "london", "milan", "lisbon", "saint", "st", "san",
]);

/** Words that mark a different team at the same club. */
const SQUAD_MARKERS = /\b(women|w|ladies|femenino|feminin|frauen|u\d{2}|ii|b|reserves?|youth)\b/g;

export function normalise(name: string): string {
  const plain = name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ø/gi, "o")
    .replace(/ł/gi, "l")
    .replace(/ß/g, "ss")
    .replace(/æ/gi, "ae")
    .toLowerCase()
    .replace(/&/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const words = plain.split(" ").filter((w) => !NOISE.has(w));
  const stripped = words.length ? words.join(" ") : plain;
  return ALIASES[stripped] ?? stripped;
}

const squad = (n: string) => [...n.matchAll(SQUAD_MARKERS)].map((m) => m[0]).sort().join(",");

/** 0 to 1. Above 0.75 is treated as the same team. */
export function similarity(a: string, b: string): number {
  const x = normalise(a);
  const y = normalise(b);
  if (!x || !y) return 0;
  // "Arsenal" and "Arsenal Women" must never match, however alike the names look.
  if (squad(x) !== squad(y)) return 0;
  if (x === y) return 1;
  const xs = new Set(x.split(" "));
  const ys = new Set(y.split(" "));
  const shared = [...xs].filter((w) => ys.has(w)).length;
  const smaller = Math.min(xs.size, ys.size);
  if (shared === smaller && shared > 0) {
    // One name contains the other. A bare "United" or "City" is not enough to go on.
    const distinctive = [...xs].some((w) => ys.has(w) && !GENERIC.has(w));
    return distinctive ? 0.85 : 0.4;
  }
  return (2 * shared) / (xs.size + ys.size);
}

export const sameTeam = (a: string, b: string): boolean => similarity(a, b) >= 0.75;

export interface NameMatch<T> {
  item: T;
  score: number;
  swapped: boolean;
}

/** Best candidate for a fixture, in either home/away order. Null when nothing is close. */
export function matchFixture<T>(
  home: string,
  away: string,
  items: T[],
  names: (item: T) => { home: string; away: string },
): NameMatch<T> | null {
  let best: NameMatch<T> | null = null;
  for (const item of items) {
    const n = names(item);
    for (const swapped of [false, true]) {
      const h = similarity(home, swapped ? n.away : n.home);
      const a = similarity(away, swapped ? n.home : n.away);
      if (h < 0.75 || a < 0.75) continue;
      const score = (h + a) / 2;
      if (!best || score > best.score) best = { item, score, swapped };
    }
  }
  return best;
}
