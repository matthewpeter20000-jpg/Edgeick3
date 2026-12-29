import type { FakeMatch, Handler } from "./fakeUpstream.js";

/** API-Football, football-data.org and The Odds API, answering for one invented fixture. */
export function apiFootballHandler(m: FakeMatch, now: () => Date, o: { quota?: boolean } = {}): Handler {
  const ko = new Date(now().getTime() + m.inHours * 3_600_000);
  const row = (id: number, home: [number, string], away: [number, string], date: Date, status: string, g: [number, number] | null) => ({
    fixture: { id, referee: "T. Whistle", date: date.toISOString(), venue: { name: "Harbour Park", city: "Northgate" }, status: { short: status } },
    league: { id: 1, name: "Test Premier", country: "Testland", season: 2026 },
    teams: { home: { id: home[0], name: home[1] }, away: { id: away[0], name: away[1] } },
    goals: { home: g?.[0] ?? null, away: g?.[1] ?? null },
  });
  const H: [number, string] = [10, m.home];
  const A: [number, string] = [20, m.away];
  const past = (team: [number, string], wins: boolean) =>
    Array.from({ length: 12 }, (_, i) => {
      const other: [number, string] = [100 + i, `Side ${i}`];
      const d = new Date(now().getTime() - (i + 1) * 5 * 86_400_000);
      const g: [number, number] = wins ? [2, i % 3 === 0 ? 1 : 0] : [0, 1 + (i % 2)];
      return i % 2 === 0
        ? row(500 + i, team, other, d, "FT", g)
        : row(500 + i, other, team, d, "FT", [g[1], g[0]]);
    });
  return ({ url }) => {
    const u = new URL(url, "http://x");
    const ok = (response: unknown[]) => ({ json: { errors: [], results: response.length, response } });
    if (o.quota) return { json: { errors: { requests: "You have reached the request limit for the day" }, response: [] } };
    const q = u.searchParams;
    switch (u.pathname) {
      case "/teams":
        return ok(m.home.includes(q.get("search")!) ? [{ team: { id: 10, name: m.home } }] : []);
      case "/fixtures":
        if (q.get("next") || (q.get("from") && Date.parse(q.get("to")!) > now().getTime())) {
          return ok([row(1, H, A, ko, "NS", null)]);
        }
        return ok(past(q.get("team") === "10" ? H : A, q.get("team") === "10"));
      case "/fixtures/headtohead":
        return ok([row(400, H, A, new Date(now().getTime() - 200 * 86_400_000), "FT", [3, 1])]);
      case "/injuries":
        return ok([{ player: { name: "A. Striker", type: "Missing Fixture", reason: "Knee Injury" }, team: { id: 20, name: m.away } }]);
      case "/fixtures/lineups":
        return ok([]);
      case "/standings":
        return ok([{ league: { standings: [[H, A, ...Array.from({ length: 12 }, (_, i) => [100 + i, `Side ${i}`] as [number, string])]
          .map((t, i) => ({ rank: i + 1, team: { id: t[0], name: t[1] }, points: 40 - i, all: { played: 18 } }))] } }]);
      case "/odds":
        return ok([]);
      case "/status":
        return { json: { errors: [], response: { requests: { current: 12, limit_day: 100 } } } };
      default:
        return null;
    }
  };
}

export function oddsApiHandler(m: FakeMatch, now: () => Date, price: () => [number, number, number]): Handler {
  const ko = new Date(now().getTime() + m.inHours * 3_600_000).toISOString();
  const event = { id: "ev1", sport_key: "soccer_test", commence_time: ko, home_team: m.home, away_team: m.away };
  return ({ url }) => {
    const u = new URL(url, "http://x");
    if (u.pathname === "/v4/sports/") {
      return {
        headers: { "x-requests-remaining": "480" },
        json: [
          { key: "soccer_test", group: "Soccer", title: "Test Premier", has_outrights: false },
          { key: "soccer_test_winner", group: "Soccer", title: "Winner", has_outrights: true },
          { key: "tennis_test", group: "Tennis", title: "Tennis", has_outrights: false },
        ],
      };
    }
    if (u.pathname === "/v4/sports/soccer_test/events") return { json: [event] };
    if (u.pathname === "/v4/sports/soccer_test/events/ev1/odds") {
      const [h, d, a] = price();
      const book = (key: string, title: string, f: number) => ({
        key, title,
        markets: [
          { key: "h2h", outcomes: [{ name: m.home, price: h * f }, { name: m.away, price: a }, { name: "Draw", price: d }] },
          { key: "totals", outcomes: [{ name: "Over", price: 1.8, point: 2.5 }, { name: "Under", price: 2.05, point: 2.5 }] },
          { key: "btts", outcomes: [{ name: "Yes", price: 1.9 }, { name: "No", price: 1.9 }] },
        ],
      });
      return { json: { ...event, bookmakers: [book("pinnacle", "Pinnacle", 1), book("betsson", "Betsson", 1), book("unibet_se", "Unibet", 1)] } };
    }
    return null;
  };
}

export function footballDataHandler(m: FakeMatch, now: () => Date): Handler {
  const H = { id: 1, name: `${m.home} FC`, shortName: m.home };
  const A = { id: 2, name: m.away, shortName: m.away };
  const at = (days: number) => new Date(now().getTime() + days * 86_400_000).toISOString();
  const match = (id: number, home: object, away: object, utcDate: string, status: string, g: [number, number] | null) => ({
    id, utcDate, status, area: { name: "Testland" }, competition: { code: "TP", name: "Test Premier" },
    homeTeam: home, awayTeam: away, score: { fullTime: { home: g?.[0] ?? null, away: g?.[1] ?? null } },
  });
  const other = { id: 9, name: "Side 9", shortName: "Side 9" };
  return ({ url }) => {
    const u = new URL(url, "http://x");
    if (u.pathname === "/v4/matches") {
      return { json: { matches: [
        { id: 77, utcDate: at(2), status: "TIMED", competition: { name: "Cup" }, homeTeam: { id: null, name: null }, awayTeam: { id: null, name: null } },
        match(7, H, A, at(m.inHours / 24), "TIMED", null),
      ] } };
    }
    const team = /^\/v4\/teams\/(\d)\/matches$/.exec(u.pathname)?.[1];
    if (team) {
      const t = team === "1" ? H : A;
      return { json: { matches: Array.from({ length: 8 }, (_, i) =>
        i % 2 ? match(i, other, t, at(-7 * (i + 1)), "FINISHED", [0, 2]) : match(i, t, other, at(-7 * (i + 1)), "FINISHED", [2, 1])) } };
    }
    if (u.pathname === "/v4/matches/7/head2head") {
      return { json: { matches: [match(3, H, A, at(-180), "FINISHED", [1, 0])] } };
    }
    if (u.pathname === "/v4/competitions/TP/standings") {
      return { json: { standings: [{ type: "TOTAL", table: [H, A].map((t, i) => ({ position: i + 1, team: t, playedGames: 18, points: 40 - i })) }] } };
    }
    return null;
  };
}
