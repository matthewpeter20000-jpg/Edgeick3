import { loadConfig } from "./config.js";
import { runChecks } from "./diagnostics.js";
import { GeminiClient } from "./providers/gemini.js";

const config = loadConfig();
const checks = await runChecks(config, new GeminiClient(config));
for (const c of checks) {
  console.log(`${{ ok: "PASS", off: "OFF ", error: "FAIL" }[c.state]}  ${c.name}: ${c.detail}`);
}
process.exitCode = checks.some((c) => c.state === "error") ? 1 : 0;
