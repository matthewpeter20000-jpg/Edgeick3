import type { Market, Side } from "../types";

export interface ParsedRow {
  home: string;
  away: string;
  league?: string;
  date?: string;
  market: Market;
  /** Something in the line was guessed, so the user should look at it */
  unsure: boolean;
}

export interface ParseResult {
  rows: ParsedRow[];
  /** Lines that hold text but no match */
  unread: string[];
}

const fold = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const num = (s: string) => Number(s.replace(",", "."));
const validLine = (n: number) => Number.isInteger(n * 4) && Math.abs(n) <= 10;

/** Which side a phrase names: "home", "team 1", or the club itself. */
function sideOf(text: string, home: string, away: string): Side | null {
  const t = fold(text).replace(/[()]/g, "").trim();
  if (!t) return null;
  if (/^(home|home team|h|h1|t1|it1|team 1|1|w1|ah1)$/.test(t)) return "home";
  if (/^(away|away team|a|h2|t2|it2|team 2|2|w2|ah2)$/.test(t)) return "away";
  const h = fold(home);
  const a = fold(away);
  const names = (club: string) => club === t || (t.length >= 3 && (club.startsWith(`${t} `) || club.split(" ").includes(t) || t.startsWith(`${club} `)));
  const isHome = Boolean(h) && names(h);
  const isAway = Boolean(a) && names(a);
  return isHome === isAway ? null : isHome ? "home" : "away";
}

/** Read a market as people and betting apps write it. Null when the text is not a market. */
export function parseMarket(raw: string, home = "", away = ""): { market: Market; unsure: boolean } | null {
  const t = fold(raw)
    .replace(/^(pick|tip|bet|prediction|market|verdict)\s*[:=-]\s*/, "")
    .replace(/^[([]+(?=\D)|[)\]]+$/g, (x) => (x.startsWith(")") && raw.includes("(") ? x : ""))
    .replace(/\s*@\s*\d+(?:[.,]\d+)?$/, "")
    .trim();
  if (!t) return null;
  const sure = (market: Market) => ({ market, unsure: false });

  if (/^(auto|auto-?suggest.*|best market|any|\?)$/.test(t)) return sure({ kind: "auto" });
  if (/^(w1|1|home|home win|home to win|hw|ft 1|1 \(home\))$/.test(t)) return sure({ kind: "result", pick: "home" });
  if (/^(w2|2|away|away win|away to win|aw|ft 2|2 \(away\))$/.test(t)) return sure({ kind: "result", pick: "away" });
  if (/^(x|draw|d|tie|ft x)$/.test(t)) return sure({ kind: "result", pick: "draw" });

  const dc = t.replace(/^(double chance|dc)\s*[:-]?\s*/, "").replace(/\s*(double chance|dc)$/, "").replace(/\s+/g, "");
  if (/^(1x|x1|1\/x|1orx|homeordraw|home\/draw|w1x)$/.test(dc)) return sure({ kind: "double_chance", pick: "1X" });
  if (/^(x2|2x|x\/2|xor2|awayordraw|draworaway|draw\/away|xw2)$/.test(dc)) return sure({ kind: "double_chance", pick: "X2" });
  if (/^(12|1\/2|1or2|homeoraway|home\/away|nodraw)$/.test(dc)) return sure({ kind: "double_chance", pick: "12" });

  const btts = /^(?:btts|gg\/ng|both teams? to score|both to score|bts)\s*[:\-(]?\s*(yes|no|y|n|gg|ng)?\)?$/.exec(t);
  if (btts) return sure({ kind: "btts", pick: /^n/.test(btts[1] ?? "") ? "no" : "yes" });
  if (/^(gg|goal goal)$/.test(t)) return sure({ kind: "btts", pick: "yes" });
  if (/^(ng|no goal|both teams not to score)$/.test(t)) return sure({ kind: "btts", pick: "no" });

  const total = /^(.*?)\s*\b(over|under|ov|un|o|u|tb|tm)\s*[:(]?\s*(\d+(?:[.,]\d+)?)\)?\s*(?:total\s*)?(?:goals?|gls)?$/.exec(t);
  if (total) {
    const line = num(total[3]!);
    if (line > 0 && validLine(line)) {
      const side = /^(o|tb)/.test(total[2]!) ? "over" : "under";
      const who = total[1]!.replace(/\b(total|goals?|team|to score|match|ft)\b/g, " ").replace(/[:\-]+$/, "").trim();
      const wholeTeam = total[1]!.trim();
      if (!who) return sure({ kind: "total", side, line });
      const team = sideOf(who, home, away) ?? sideOf(wholeTeam, home, away);
      if (team) return sure({ kind: "team_total", team, side, line });
    }
    return null;
  }

  const handicap = /^(.*?)\s*\(?\s*([+\-\u2212\u2013]\s*\d+(?:[.,]\d+)?|0)\s*\)?$/.exec(t);
  if (handicap) {
    const line = num(handicap[2]!.replace(/[\u2212\u2013]/g, "-").replace(/\s/g, ""));
    const label = handicap[1]!.trim();
    const who = label.replace(/\b(asian|european)?\s*(handicap|hcp|ah|eh|spread)\b/g, " ").replace(/[:\s]+$/, "").trim();
    if (validLine(line)) {
      const team = sideOf(who, home, away);
      if (team) return sure({ kind: "handicap", team, line });
      // "-1.5" on its own does not say whose. Home is the usual meaning, so ask for a look.
      if (!who && (label || line !== 0)) return { market: { kind: "handicap", team: "home", line }, unsure: true };
    }
    return null;
  }

  const win = /^(.+?)\s+(?:to win|win|wins|ml|moneyline)$/.exec(t);
  const winner = win && sideOf(win[1]!, home, away);
  if (winner) return sure({ kind: "result", pick: winner });
  const orDraw = /^(.+?)\s+(?:or|\/)\s+(?:draw|x)$/.exec(t);
  const cover = orDraw && sideOf(orDraw[1]!, home, away);
  if (cover) return sure({ kind: "double_chance", pick: cover === "home" ? "1X" : "X2" });
  // A bare club name after the fixture is that club to win.
  const bare = home && away ? sideOf(t, home, away) : null;
  return bare ? sure({ kind: "result", pick: bare }) : null;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const toDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function real(y: number, m: number, d: number): Date | null {
  const x = new Date(y, m - 1, d);
  return x.getFullYear() === y && x.getMonth() === m - 1 && x.getDate() === d ? x : null;
}

/** Take a date out of the line. Day comes before month, as in 30/12. */
export function takeDate(line: string, today: Date): { rest: string; date?: string; unsure: boolean } {
  const without = (m: RegExpExecArray) => `${line.slice(0, m.index)} ${line.slice(m.index + m[0].length)}`;
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(line);
  if (iso) {
    const d = real(+iso[1]!, +iso[2]!, +iso[3]!);
    if (d) return { rest: without(iso), date: toDay(d), unsure: false };
  }
  const dmy = /(?<![\d.])(\d{1,2})[/.](\d{1,2})[/.]((?:20)?\d{2})(?![\d])/.exec(line) ?? /(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/.exec(line);
  if (dmy) {
    const day = +dmy[1]!;
    const month = +dmy[2]!;
    let d: Date | null;
    if (dmy[3]) d = real(+dmy[3] < 100 ? 2000 + +dmy[3] : +dmy[3], month, day);
    else {
      d = real(today.getFullYear(), month, day);
      // "02/01" typed in late December means next month, not eleven months ago.
      if (d && today.getTime() - d.getTime() > 60 * 86_400_000) d = real(today.getFullYear() + 1, month, day);
    }
    if (d) return { rest: without(dmy), date: toDay(d), unsure: day <= 12 && month <= 12 && day !== month };
  }
  const word = /\b(today|tonight|tomorrow)\b/i.exec(line);
  if (word) {
    const d = new Date(today);
    if (word[1]!.toLowerCase() === "tomorrow") d.setDate(d.getDate() + 1);
    return { rest: without(word), date: toDay(d), unsure: false };
  }
  return { rest: line, unsure: false };
}

const tidy = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s\-–—:;,.|*"'“”]+|[\s\-–—:;,|*"'“”]+$/g, "").trim();
const hasLetters = (s: string) => /\p{L}{2,}/u.test(s);

/** A market stuck on the end of a team name without a separator, as in "Lyon Over 2.5". */
const TAIL =
  /\s+((?:w1|w2|1x|x2|btts(?:\s+(?:yes|no))?|gg|ng|(?:over|under)\s*\d+(?:[.,]\d+)?(?:\s*goals?)?|[ou]\d[.,]\d+|draw|[+-]\d+(?:[.,]\d+)?))\s*$/i;

function parseLine(line: string, today: Date): ParsedRow | null {
  let s = line
    // List markers: "1.", "2)", "#3", bullets and emoji
    .replace(/^\s*(?:#?\d{1,2}\s*[.)\]:]\s+|#\d{1,2}\s+|\d{1,2}\s+(?=\p{Lu}))/u, "")
    .replace(/^[^\p{L}\p{N}]+/u, "");
  const dated = takeDate(s, today);
  s = dated.rest
    // Kickoff times and weekday names
    .replace(/\b(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\b[,.]?/gi, " ")
    .replace(/\b\d{1,2}:\d{2}\s*(?:am|pm)?\b/gi, " ");

  let left: string;
  let right: string;
  const versus = /\s+(?:vs?\.?|versus)\s+/i.exec(s);
  if (versus) {
    left = s.slice(0, versus.index);
    right = s.slice(versus.index + versus[0].length);
  } else {
    const dash = /\s+[-–—]\s+/.exec(tidy(s));
    if (!dash) return null;
    left = tidy(s).slice(0, dash.index);
    right = tidy(s).slice(dash.index + dash[0].length);
  }

  // "Premier League: Arsenal vs Chelsea"
  let league: string | undefined;
  const prefix = /^(.{3,60}?)\s*[:|]\s*(.+)$/.exec(tidy(left));
  if (prefix && hasLetters(prefix[1]!)) {
    league = tidy(prefix[1]!);
    left = prefix[2]!;
  }
  const home = tidy(left);

  const cut = /\s+[-–—]\s+|\s*[|:;,\t]\s*|\s+(?=\()|\s*(?:→|=>|->)\s*/.exec(right);
  let away = tidy(cut ? right.slice(0, cut.index) : right);
  const extras = cut ? right.slice(cut.index + cut[0].length).split(/\s+[-–—]\s+(?=[^\d])|\s*[|;\t]\s*|,\s+/) : [];
  let marketText = "";
  if (!extras.length) {
    const tail = TAIL.exec(away);
    if (tail) {
      marketText = tail[1]!;
      away = tidy(away.slice(0, tail.index));
    }
  }
  if (!hasLetters(home) || !hasLetters(away) || home.length > 80 || away.length > 80) return null;

  let market: Market = { kind: "auto" };
  let unsure = dated.unsure;
  let found = false;
  for (const part of marketText ? [marketText] : extras) {
    const text = part.trim();
    if (!text || !/[\p{L}\p{N}]/u.test(text)) continue;
    const m = found ? null : parseMarket(text, home, away);
    if (m) {
      market = m.market;
      unsure ||= m.unsure;
      found = true;
    } else if (!league && hasLetters(text) && !/\d/.test(text)) {
      league = tidy(text.replace(/^\(|\)$/g, ""));
    } else if (!found) {
      unsure = true;
    }
  }
  return {
    home,
    away,
    ...(league ? { league } : {}),
    ...(dated.date ? { date: dated.date } : {}),
    market,
    unsure,
  };
}

/** Parse a pasted list. A line ending in ":" with no match on it names the league for what follows. */
export function parseMatches(text: string, today = new Date()): ParseResult {
  const rows: ParsedRow[] = [];
  const unread: string[] = [];
  let heading: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = parseLine(line, today);
    if (row) {
      rows.push(!row.league && heading ? { ...row, league: heading } : row);
      continue;
    }
    const title = tidy(line);
    if (/:\s*$/.test(line) && hasLetters(title) && title.length <= 60) heading = title;
    else if (hasLetters(line)) unread.push(line.trim());
  }
  return { rows, unread };
}
