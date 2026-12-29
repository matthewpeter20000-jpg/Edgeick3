import { z } from "zod";
import type { Config } from "../config.js";
import type { Source } from "../domain/types.js";
import { UpstreamError, messageOf } from "../lib/errors.js";
import { fetchJson } from "../lib/http.js";
import { Limiter } from "../lib/limiter.js";

/**
 * Gemini, through the Interactions API (POST /v1beta/interactions).
 *
 * The client has exactly two kinds of request and they never mix:
 *   research()   google_search only, free text back, citations attached
 *   structure()  no tools at all, JSON back, checked with Zod
 * `send` refuses any request that carries both.
 */

const Annotation = z.looseObject({
  type: z.string(),
  url: z.string().optional(),
  title: z.string().optional(),
  start_index: z.number().optional(),
  end_index: z.number().optional(),
});
const Block = z.looseObject({
  type: z.string(),
  text: z.string().optional(),
  annotations: z.array(Annotation).nullish(),
});
const Step = z.looseObject({
  type: z.string(),
  content: z.array(Block).nullish(),
  arguments: z.looseObject({ queries: z.array(z.string()).nullish() }).nullish(),
});
const Interaction = z.looseObject({
  status: z.string().optional(),
  steps: z.array(Step).default([]),
});
type Interaction = z.infer<typeof Interaction>;

export interface Research {
  /** The model's text with [S1]-style markers where Google attached a citation */
  text: string;
  sources: Source[];
  /** The exact text each citation covers, widened to whole lines */
  passages: { sourceId: string; text: string }[];
  queries: string[];
}

export interface ImageInput {
  mimeType: string;
  data: string;
}

type Thinking = "minimal" | "low" | "medium" | "high";

export class GeminiClient {
  private readonly limiter: Limiter;

  constructor(private readonly config: Config) {
    this.limiter = new Limiter(config.GEMINI_CONCURRENCY);
  }

  get enabled(): boolean {
    return Boolean(this.config.GEMINI_API_KEY);
  }

  /** Web research. `prefix` keeps source ids unique when several results are merged. */
  async research(
    prompt: string,
    o: { prefix: string; system: string; signal?: AbortSignal | undefined },
  ): Promise<Research> {
    const reply = await this.send(
      {
        model: this.config.GEMINI_RESEARCH_MODEL,
        system_instruction: o.system,
        input: prompt,
        tools: [{ type: "google_search" }],
      },
      o.signal,
    );
    const research = annotate(reply, o.prefix);
    if (!research.text.trim()) throw new UpstreamError("Gemini", null, "returned an empty answer");
    research.sources = await Promise.all(research.sources.map((s) => this.resolveSource(s, o.signal)));
    return research;
  }

  /** JSON extraction or reasoning. Re-prompts once when the reply does not match the schema. */
  async structure<S extends z.ZodType>(
    schema: S,
    prompt: string,
    o: {
      system: string;
      model?: string;
      thinking?: Thinking;
      images?: ImageInput[];
      signal?: AbortSignal | undefined;
    },
  ): Promise<z.infer<S>> {
    const jsonSchema = toGeminiSchema(z.toJSONSchema(schema, { target: "draft-2020-12", io: "input" }));
    let text = prompt;
    let useSchema = true;
    let problem = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const request = (withSchema: boolean) => ({
        model: o.model ?? this.config.GEMINI_REASONING_MODEL,
        system_instruction: o.system,
        input: [
          {
            type: "text",
            text: withSchema
              ? text
              : `${text}\n\nReply with JSON only, matching this JSON Schema:\n${JSON.stringify(jsonSchema)}`,
          },
          ...(o.images ?? []).map((i) => ({ type: "image", data: i.data, mime_type: i.mimeType })),
        ],
        response_format: {
          type: "text",
          mime_type: "application/json",
          ...(withSchema ? { schema: jsonSchema } : {}),
        },
        generation_config: { thinking_level: o.thinking ?? "low" },
      });
      let reply: Interaction;
      try {
        reply = await this.send(request(useSchema), o.signal);
      } catch (e) {
        // Gemini rejects schemas it finds too complex with a 400. Describe the shape in words then.
        if (!useSchema || !(e instanceof UpstreamError) || e.status !== 400) throw e;
        useSchema = false;
        reply = await this.send(request(false), o.signal);
      }
      const raw = outputText(reply);
      try {
        return schema.parse(JSON.parse(stripFence(raw)));
      } catch (e) {
        problem = e instanceof z.ZodError ? z.prettifyError(e) : messageOf(e);
        text = `${prompt}\n\nYour previous reply was rejected:\n${problem.slice(0, 1500)}\nReturn corrected JSON only.`;
      }
    }
    throw new UpstreamError("Gemini", null, `returned invalid JSON twice (${problem.slice(0, 200)})`);
  }

  private send(body: Record<string, unknown>, signal?: AbortSignal): Promise<Interaction> {
    if (!this.config.GEMINI_API_KEY) {
      return Promise.reject(new UpstreamError("Gemini", null, "GEMINI_API_KEY is not set"));
    }
    if (body.tools && body.response_format) {
      throw new Error("Search and structured output must be separate requests");
    }
    return this.limiter.run(async () => {
      const { data } = await fetchJson(`${this.config.GEMINI_BASE_URL}/v1beta/interactions`, {
        provider: "Gemini",
        method: "POST",
        headers: { "x-goog-api-key": this.config.GEMINI_API_KEY! },
        // store:false asks Google not to keep the exchange for later retrieval.
        body: { ...body, store: false },
        signal,
        timeoutMs: this.config.UPSTREAM_TIMEOUT_MS,
        baseDelayMs: this.config.RETRY_BASE_DELAY_MS,
      });
      const reply = Interaction.parse(data);
      if (reply.status === "failed" || reply.status === "cancelled") {
        throw new UpstreamError("Gemini", null, `the request ended as "${reply.status}"`);
      }
      return reply;
    });
  }

  /**
   * Citations point at a Google redirect address. Swap in the real page address when Google
   * gives it. Only Google's own redirect host is contacted, and the redirect is never followed.
   */
  private async resolveSource(s: Source, signal?: AbortSignal): Promise<Source> {
    let url: URL;
    try {
      url = new URL(s.url);
    } catch {
      return s;
    }
    if (url.protocol !== "https:" || url.hostname !== "vertexaisearch.cloud.google.com") return s;
    try {
      const timeout = AbortSignal.timeout(4000);
      const res = await fetch(url, {
        method: "HEAD",
        redirect: "manual",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      const target = res.headers.get("location");
      return target?.startsWith("http") ? { ...s, url: target } : s;
    } catch {
      return s;
    }
  }
}

const outputBlocks = (r: Interaction) =>
  r.steps
    .filter((s) => s.type === "model_output")
    .flatMap((s) => s.content ?? [])
    .filter((b) => b.type === "text" && b.text);

const outputText = (r: Interaction): string => outputBlocks(r).map((b) => b.text).join("");

const stripFence = (s: string): string =>
  s.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");

/** Put [prefix+n] markers into the text at the end of every cited passage. */
export function annotate(reply: unknown, prefix: string): Research {
  const r = Interaction.parse(reply);
  const byUrl = new Map<string, Source>();
  const parts: string[] = [];
  const passages: Research["passages"] = [];
  for (const block of outputBlocks(r)) {
    // The API reference defines the offsets as bytes, so accented names would shift string indexes.
    const bytes = Buffer.from(block.text!, "utf8");
    const marks = new Map<number, Set<string>>();
    for (const a of block.annotations ?? []) {
      if (a.type !== "url_citation" || !a.url || !/^https?:\/\//.test(a.url)) continue;
      let source = byUrl.get(a.url);
      if (!source) {
        source = {
          id: `${prefix}${byUrl.size + 1}`,
          title: a.title?.trim() || hostOf(a.url),
          url: a.url,
          via: "web",
        };
        byUrl.set(a.url, source);
      }
      let end = Math.min(Math.max(a.end_index ?? bytes.length, 0), bytes.length);
      // Never split a multi-byte character.
      while (end < bytes.length && (bytes[end]! & 0xc0) === 0x80) end++;
      let lineStart = Math.min(Math.max(a.start_index ?? Math.max(end - 1, 0), 0), end);
      while (lineStart > 0 && bytes[lineStart - 1] !== 0x0a) lineStart--;
      let lineEnd = end;
      while (lineEnd < bytes.length && bytes[lineEnd] !== 0x0a) lineEnd++;
      passages.push({ sourceId: source.id, text: bytes.subarray(lineStart, lineEnd).toString("utf8") });
      const at = marks.get(end) ?? new Set<string>();
      at.add(source.id);
      marks.set(end, at);
    }
    let out = "";
    let from = 0;
    for (const [end, ids] of [...marks].sort((x, y) => x[0] - y[0])) {
      out += bytes.subarray(from, end).toString("utf8") + [...ids].map((i) => `[${i}]`).join("");
      from = end;
    }
    parts.push(out + bytes.subarray(from).toString("utf8"));
  }
  const queries = r.steps
    .filter((s) => s.type === "google_search_call")
    .flatMap((s) => s.arguments?.queries ?? []);
  return {
    text: parts.join("\n"),
    sources: [...byUrl.values()],
    passages,
    queries: [...new Set(queries)],
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

const KEPT = new Set([
  "type", "title", "description", "properties", "required", "additionalProperties",
  "enum", "format", "minimum", "maximum", "items", "prefixItems", "minItems", "maxItems",
]);

/** Reduce a Zod-made JSON Schema to the keywords Gemini documents. */
export function toGeminiSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(toGeminiSchema);
  if (!node || typeof node !== "object") return node;
  const n = node as Record<string, unknown>;

  // Zod writes nullable as anyOf [X, null]; Gemini documents the type-array form.
  if (Array.isArray(n.anyOf)) {
    const options = n.anyOf as Record<string, unknown>[];
    const real = options.filter((o) => o.type !== "null");
    if (real.length === 1 && options.length === 2) {
      const inner = toGeminiSchema({ ...real[0], description: n.description ?? real[0]!.description }) as Record<
        string,
        unknown
      >;
      const out: Record<string, unknown> = { ...inner, type: [inner.type as string, "null"] };
      if (Array.isArray(out.enum)) out.enum = [...out.enum, null];
      return out;
    }
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(n)) {
    if (k === "const") {
      out.enum = [v];
      continue;
    }
    if (!KEPT.has(k) || v === undefined) continue;
    // Zod bounds every integer at 2^53, which tells the model nothing.
    if ((k === "minimum" || k === "maximum") && Math.abs(v as number) === Number.MAX_SAFE_INTEGER) continue;
    if (k === "properties") {
      out.properties = Object.fromEntries(
        Object.entries(v as Record<string, unknown>).map(([name, s]) => [name, toGeminiSchema(s)]),
      );
    } else if (k === "items" || k === "prefixItems") {
      out[k] = toGeminiSchema(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}
