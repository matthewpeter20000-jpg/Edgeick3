import { createApp } from "./app.js";
import { loadConfig } from "./config.js";

let config;
try {
  config = loadConfig();
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}

const { app, housekeeping } = createApp(config);
await housekeeping();
setInterval(() => void housekeeping().catch(console.error), 3_600_000).unref();

const server = app.listen(config.PORT, config.HOST, () => {
  console.log(`EdgePick 3 backend on http://${config.HOST}:${config.PORT}`);
  if (!config.GEMINI_API_KEY) console.warn("GEMINI_API_KEY is not set. Research will not work until it is.");
  if (!config.APP_ACCESS_TOKEN) console.warn("APP_ACCESS_TOKEN is not set. Anyone who can reach this server can use it.");
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
