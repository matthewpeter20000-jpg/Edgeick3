import path from "node:path";
import cors from "cors";
import express, { type Express } from "express";
import type { Config } from "./config.js";
import { CreateRunSchema, type Run } from "./domain/types.js";
import { runChecks } from "./diagnostics.js";
import { PublicError } from "./lib/errors.js";
import { JsonStore, TtlCache } from "./lib/store.js";
import { errorHandler, notFound } from "./middleware/errors.js";
import { rateLimit, requireToken } from "./middleware/security.js";
import { OddsHistory } from "./model/oddsHistory.js";
import { Runner } from "./pipeline/runner.js";
import { GeminiClient } from "./providers/gemini.js";
import { OcrRequest, readScreenshots } from "./routes/ocr.js";
import { createSports } from "./sports/registry.js";

const HOUR = 3_600_000;

export interface AppBundle {
  app: Express;
  runner: Runner;
  housekeeping: () => Promise<void>;
}

export function createApp(config: Config, now?: () => Date): AppBundle {
  const gemini = new GeminiClient(config);
  const cache = new TtlCache(new JsonStore(path.join(config.DATA_DIR, "cache")));
  const oddsHistory = new OddsHistory(new JsonStore(path.join(config.DATA_DIR, "odds")));
  const sports = createSports(config);
  const runner = new Runner({
    config,
    gemini,
    cache,
    oddsHistory,
    sports,
    store: new JsonStore(path.join(config.DATA_DIR, "runs")),
    ...(now ? { now } : {}),
  });

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.TRUST_PROXY);
  // The Android app sends no Origin header, so it is unaffected. Browsers need to be listed.
  app.use(cors({ origin: config.ALLOWED_ORIGINS, maxAge: 600 }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true, service: "edgepick3", ready: gemini.enabled });
  });

  const v1 = express.Router();
  v1.use(rateLimit({ max: config.RATE_LIMIT_PER_MINUTE, windowMs: 60_000, what: "requests" }));
  v1.use(requireToken(config.APP_ACCESS_TOKEN));

  v1.get("/status", (_req, res) => {
    res.json({
      ready: gemini.enabled,
      sports: [...sports.values()].map((s) => ({ id: s.id, label: s.label })),
      providers: {
        gemini: gemini.enabled,
        apiFootball: Boolean(config.API_FOOTBALL_KEY),
        footballData: Boolean(config.FOOTBALL_DATA_KEY),
        oddsApi: Boolean(config.ODDS_API_KEY),
      },
      tokenRequired: Boolean(config.APP_ACCESS_TOKEN),
    });
  });

  v1.post("/checks", rateLimit({ max: 6, windowMs: HOUR, what: "service checks" }), async (_req, res) => {
    res.json({ checks: await runChecks(config, gemini) });
  });

  v1.post(
    "/ocr",
    rateLimit({ max: config.OCR_PER_HOUR, windowMs: HOUR, what: "screenshot uploads" }),
    express.json({ limit: "30mb" }),
    async (req, res) => {
      const body = OcrRequest.parse(req.body);
      res.json(await readScreenshots(gemini, config, body, (now?.() ?? new Date()).toISOString().slice(0, 10)));
    },
  );

  v1.post(
    "/runs",
    express.json({ limit: "100kb" }),
    // Validate first, so a rejected request does not use up an hourly run.
    (req, _res, next) => {
      req.body = CreateRunSchema.parse(req.body);
      next();
    },
    rateLimit({ max: config.RUNS_PER_HOUR, windowMs: HOUR, what: "analysis runs" }),
    async (req, res) => {
      res.status(202).json(slim(await runner.create(req.body)));
    },
  );

  v1.get("/runs/:id", async (req, res) => {
    const id = String(req.params.id);
    const run = /^[0-9a-f-]{36}$/.test(id) ? await runner.get(id) : null;
    if (!run) throw new PublicError(404, "run_not_found", "The server no longer has this run.");
    res.json(slim(run));
  });

  v1.delete("/runs/:id", (req, res) => {
    runner.cancel(String(req.params.id));
    res.status(204).end();
  });

  app.use("/v1", v1);
  app.use(notFound);
  app.use(errorHandler);

  return {
    app,
    runner,
    async housekeeping() {
      await runner.recover();
      await cache.sweep();
      await oddsHistory.sweep(21 * 24 * HOUR);
    },
  };
}

/** Full reports are large, so they are only sent once the run has ended. */
const slim = (run: Run): Run => (run.status === "running" ? { ...run, matches: [] } : run);
