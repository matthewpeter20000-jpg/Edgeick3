import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isAbort } from "./errors.js";

export const hash = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 40);

/** Small JSON documents on disk, written atomically so a crash never leaves half a file. */
export class JsonStore {
  constructor(private readonly dir: string) {}

  private file(id: string): string {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new Error("Bad document id");
    return path.join(this.dir, `${id}.json`);
  }

  async read<T>(id: string): Promise<T | null> {
    try {
      return JSON.parse(await readFile(this.file(id), "utf8")) as T;
    } catch {
      return null;
    }
  }

  async write(id: string, value: unknown): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const target = this.file(id);
    const temp = `${target}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(value));
    await rename(temp, target);
  }

  async remove(id: string): Promise<void> {
    await rm(this.file(id), { force: true });
  }

  async ids(): Promise<string[]> {
    try {
      return (await readdir(this.dir)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
    } catch {
      return [];
    }
  }
}

interface Entry<T> {
  expires: number;
  value: T;
}

/**
 * Cache with a time limit per entry, kept in memory and on disk.
 * Two callers asking for the same key at the same time share one piece of work.
 */
export class TtlCache {
  private readonly memory = new Map<string, Entry<unknown>>();
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(
    private readonly store: JsonStore,
    private readonly now: () => number = Date.now,
  ) {}

  async getOrCreate<T>(
    keyParts: unknown,
    ttlMs: number | ((value: T) => number),
    create: () => Promise<T>,
    options: { refresh?: boolean } = {},
  ): Promise<T> {
    const key = hash(keyParts);
    const running = this.inFlight.get(key) as Promise<T> | undefined;
    if (running) {
      try {
        return await running;
      } catch (e) {
        // The other caller cancelled its run. That must not take this one down with it.
        if (isAbort(e)) return this.getOrCreate(keyParts, ttlMs, create, options);
        throw e;
      }
    }
    const work = (async () => {
      if (!options.refresh) {
        const hit =
          (this.memory.get(key) as Entry<T> | undefined) ?? (await this.store.read<Entry<T>>(key));
        if (hit && hit.expires > this.now()) {
          this.memory.set(key, hit);
          return hit.value;
        }
      }
      const value = await create();
      const ttl = typeof ttlMs === "function" ? ttlMs(value) : ttlMs;
      if (ttl > 0) {
        const entry = { expires: this.now() + ttl, value };
        this.memory.set(key, entry);
        await this.store.write(key, entry);
      }
      return value;
    })();
    this.inFlight.set(key, work);
    try {
      return await work;
    } finally {
      if (this.inFlight.get(key) === work) this.inFlight.delete(key);
    }
  }

  async sweep(): Promise<void> {
    const now = this.now();
    for (const [k, e] of this.memory) if (e.expires <= now) this.memory.delete(k);
    for (const id of await this.store.ids()) {
      const e = await this.store.read<Entry<unknown>>(id);
      if (!e || e.expires <= now) await this.store.remove(id);
    }
  }
}
