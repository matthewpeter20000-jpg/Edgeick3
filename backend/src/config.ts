import { z } from "zod";

const flag = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const EnvSchema = z.object({
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_BASE_URL: z.url().default("https://generativelanguage.googleapis.com"),
  GEMINI_RESEARCH_MODEL: z.string().default("gemini-3.8-flash"),
  GEMINI_REASONING_MODEL: z.string().default("gemini-3.8-flash"),
  GEMINI_VISION_MODEL: z.string().default("gemini-3.8-flash"),
  GEMINI_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(5),

  API_FOOTBALL_KEY: z.string().optional(),
  API_FOOTBALL_BASE_URL: z.url().default("https://v3.football.api-sports.io"),
  API_FOOTBALL_MATCH_STATS: flag.default(false),
  FOOTBALL_DATA_KEY: z.string().optional(),
  FOOTBALL_DATA_BASE_URL: z.url().default("https://api.football-data.org"),
  ODDS_API_KEY: z.string().optional(),
  ODDS_API_BASE_URL: z.url().default("https://api.the-odds-api.com"),
  ODDS_API_REGIONS: z
    .string()
    .regex(/^[a-z0-9]+(,[a-z0-9]+)*$/)
    .default("eu"),
  ODDS_API_MARKETS: z
    .string()
    .regex(/^[a-z0-9_]+(,[a-z0-9_]+)*$/)
    .default("h2h,totals,btts"),

  APP_ACCESS_TOKEN: z.string().min(16, "must be at least 16 characters").optional(),
  ALLOWED_ORIGINS: z
    .string()
    .default("")
    .transform((v) => v.split(",").map((s) => s.trim()).filter(Boolean)),
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),

  MATCH_CONCURRENCY: z.coerce.number().int().min(1).max(3).default(2),
  RESEARCH_CACHE_TTL_MINUTES: z.coerce.number().min(0).max(1440).default(120),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(90),
  RUNS_PER_HOUR: z.coerce.number().int().min(1).default(10),
  OCR_PER_HOUR: z.coerce.number().int().min(1).default(40),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(1000).default(120_000),
  RETRY_BASE_DELAY_MS: z.coerce.number().int().min(1).default(1500),

  PORT: z.coerce.number().int().min(0).max(65535).default(8787),
  HOST: z.string().default("0.0.0.0"),
  DATA_DIR: z.string().default("./data"),
});

export type Config = z.infer<typeof EnvSchema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // A key left blank in .env means "not set", so the default or the optional path applies.
  const present = Object.fromEntries(
    Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ""),
  );
  const parsed = EnvSchema.safeParse(present);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment settings:\n${lines.join("\n")}`);
  }
  return parsed.data;
}
