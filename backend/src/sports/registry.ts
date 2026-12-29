import type { Config } from "../config.js";
import { createFootball } from "./football/index.js";
import type { SportAdapter } from "./types.js";

/** Add a sport by adding its adapter to this list. */
export function createSports(config: Config): Map<string, SportAdapter<any>> {
  const adapters: SportAdapter<any>[] = [createFootball(config)];
  return new Map(adapters.map((a) => [a.id, a]));
}
