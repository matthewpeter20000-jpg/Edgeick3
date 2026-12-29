# EdgePick 3

An Android app that takes up to 25 football matches, has a server research each one on the live web, and returns the three safest picks with one clear #1. Every fact shows its source. Anything that could not be confirmed says "Not verified".

| Folder | What it is |
| --- | --- |
| `backend/` | Node and TypeScript server. Holds the API keys, runs the research, scores the matches |
| `mobile/` | Expo SDK 58 app in TypeScript with Expo Router and SQLite |
| `.github/workflows/build-apk.yml` | Builds the APK on GitHub, no Expo account or computer needed |

## What has and has not been tested

- **Tested:** the server's type-check, build and 33 automated tests, including full runs against simulated versions of Gemini, API-Football, football-data.org and The Odds API. The app's parsing tests pass, and every screen was exercised in a browser against the running server.
- **Built:** the APK compiles on GitHub Actions, and the app passes its type-check there.
- **Not tested yet:** the app on a real phone, and calls to the real APIs, since no API keys were available. There are no lockfiles yet. Run `npm install` in `backend/` and `mobile/` on a computer and commit the `package-lock.json` files to stop library versions drifting between builds.
- Run **Test data services** in the app (or `npm run check:keys` in `backend/`) before anything else. It makes one small live call to each service and shows what fails.

## 1. Start the server

You need a Gemini API key from https://aistudio.google.com/apikey.

**On a host (needed if you want the app to work away from home).** `render.yaml` is ready for Render: New, Blueprint, pick this repository, enter `GEMINI_API_KEY`. Render generates `APP_ACCESS_TOKEN`; copy it from the Environment tab into the app. The `Dockerfile` in `backend/` works on any other container host. Free plans usually sleep when nothing calls them. That can cut off a long run if you close the app, so keep the app open or use a paid plan. They also lose their disk on restart, which clears cached research and saved line movement. Results already on your phone are safe.

**On your computer:**

```bash
cd backend
cp .env.example .env      # then fill in GEMINI_API_KEY and APP_ACCESS_TOKEN
npm install
npm run check:keys
npm run dev
```

The phone must be on the same Wi-Fi. In the app, enter `192.168.x.x:8787`, using your computer's address.

## 2. Get the APK

**A. GitHub, no computer needed.** Push this folder to a GitHub repository. The build starts by itself, and the Actions tab shows its progress. When it finishes, the APK is under Releases. To build again, open Actions, "Build Android APK", Run workflow. Optional: add a repository variable `EDGEPICK_API_URL` first to build your server address into the app.

**B. Expo's build service.** Needs a free Expo account.

```bash
cd mobile
npm install
npx expo install --fix
npm install -g eas-cli && eas login && eas init
eas build -p android --profile preview
```

It ends with a link and a QR code to the APK.

**C. On your own computer** (macOS or Linux, with the Android SDK, NDK and JDK 17):

```bash
eas build -p android --profile preview --local --output ./edgepick3.apk
# or without Expo's tools:
npx expo prebuild -p android && cd android && ./gradlew :app:assembleRelease
```

To install, open the APK on the phone and allow installs from that app when Android asks. Options A and the plain Gradle build sign with the standard debug key, which is fine for sideloading but not for Google Play. An APK signed by one route cannot update one from another, so uninstall first when you switch.

## 3. First run

Settings, enter the server address and access token, Save server, Test data services. Then add matches and tap **Run deep analysis**. You can close the app while it works, unless your server is on a free plan that sleeps.

## How a match is analysed

| Stage | What happens |
| --- | --- |
| A. Verify | Confirms teams, competition, kickoff and venue. Fixes reversed home and away. Skips matches that are finished, live, postponed or unconfirmed |
| B. Research | Three separate web searches (form and tactics, team news, odds) plus any data APIs you enabled |
| C. Check | Every extracted number, player and statement is compared with the exact passage Google cited. No match, no fact |
| D. Score | Probability, Safety & Edge Score, then a devil's advocate pass on the top eight and on any match that later climbs into the top three |

Search requests and structured-output requests are always separate. `backend/src/providers/gemini.ts` refuses to send one that mixes them.

### Probability

One grid of scorelines prices every market, so the picks for a match never contradict each other. The two goal expectations behind it are a blend:

| Source | Weight | When it is missing |
| --- | --- | --- |
| Bookmaker prices with the margin removed | 50% | The other weights scale up |
| Verified scoring averages and xG | 20% | Same |
| Gemini's reading of the verified fact sheet | 30% | Same |

### Safety & Edge Score

| Part | Weight |
| --- | --- |
| Win probability | 42% |
| Stability: do the three sources agree, how much do results swing | 18% |
| Squad and motivation clarity | 16% |
| Data confidence | 16% |
| Market warnings | 8% |

Low data confidence costs another 8 points and caps the match at Tier 3. The devil's advocate can take off up to 21. Tier 5 matches are never offered as picks, so a weak queue can return fewer than three.

**These weights are reasoned starting points, not values fitted to past results.** Mark picks as won or lost in the app, and the Results tab compares what the app expected with what happened. Change the weights in `backend/src/pipeline/scoring.ts` and `backend/src/sports/football/evaluate.ts`.

## Cost

One match uses 2 to 4 search requests and 3 to 5 plain Gemini requests. A single search request can run several Google queries, and Google bills per query. Current allowances are on the [grounding](https://ai.google.dev/gemini-api/docs/google-search) and [pricing](https://ai.google.dev/gemini-api/docs/pricing) pages. Research is reused for two hours, or 15 minutes when kickoff is under three hours away. The server caps runs per hour (`RUNS_PER_HOUR`).

The optional keys cut searches and improve the numbers. API-Football adds form, injuries, lineups, tables and odds. football-data.org adds form and tables for the leagues your plan covers. The Odds API adds sharp and soft bookmaker prices. If a key is missing or its quota runs out, web research covers for it and the report says so.

## Good to know

- Line movement comes from prices this server has seen itself, so it appears once a match is analysed at least twice, 30 minutes or more apart.
- Historical mode can leak the real result into the estimate. Do not use it to judge accuracy.
- The app allows `http://` only for addresses on your own network. Anything on the internet must use `https://`.
- Google's terms set display rules for search-grounded results. The app lists the searches as links. Read the terms before you distribute the app to others.
- Betting and betting-tip apps are restricted in some countries and app stores. Check the rules where you plan to share it.

## Adding a sport

Implement `SportAdapter` from `backend/src/sports/types.ts` (verify, research, evaluate, challenge) and add it in `backend/src/sports/registry.ts`. Jobs, caching, ranking, tiers and the report screen are shared. New market types also need adding in `backend/src/domain/markets.ts` and `mobile/src/types.ts`; `npm run typecheck` in `backend/` fails if the two disagree.

## API

All `/v1` routes need `Authorization: Bearer <APP_ACCESS_TOKEN>` when a token is set.

| Route | Purpose |
| --- | --- |
| `GET /health` | Liveness, no token |
| `GET /v1/status` | Which providers are on |
| `POST /v1/checks` | One live test call per provider |
| `POST /v1/ocr` | Screenshots in, match rows out |
| `POST /v1/runs` | Start an analysis, returns its id |
| `GET /v1/runs/:id` | Progress, then the full reports |
| `DELETE /v1/runs/:id` | Stop it |
