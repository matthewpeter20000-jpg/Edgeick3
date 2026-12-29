import { createHash, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { PublicError } from "../lib/errors.js";

const digest = (s: string) => createHash("sha256").update(s).digest();

/** Requires `Authorization: Bearer <APP_ACCESS_TOKEN>` when a token is configured. */
export function requireToken(token: string | undefined): RequestHandler {
  if (!token) return (_req, _res, next) => next();
  const expected = digest(token);
  return (req: Request, _res: Response, next: NextFunction) => {
    const given = /^Bearer (.+)$/.exec(req.get("authorization") ?? "")?.[1] ?? "";
    if (timingSafeEqual(digest(given), expected)) return next();
    next(
      new PublicError(401, "bad_token", "The access token is missing or wrong. Check it in Settings."),
    );
  };
}

/** Sliding-window limit per client IP, held in memory. */
export function rateLimit(o: { max: number; windowMs: number; what: string }): RequestHandler {
  const hits = new Map<string, number[]>();
  let lastSweep = Date.now();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (now - lastSweep > o.windowMs) {
      for (const [ip, times] of hits) if (!times.some((t) => now - t < o.windowMs)) hits.delete(ip);
      lastSweep = now;
    }
    const ip = req.ip ?? "unknown";
    const recent = (hits.get(ip) ?? []).filter((t) => now - t < o.windowMs);
    res.setHeader("RateLimit-Limit", String(o.max));
    res.setHeader("RateLimit-Remaining", String(Math.max(0, o.max - recent.length - 1)));
    if (recent.length >= o.max) {
      const seconds = Math.ceil((recent[0]! + o.windowMs - now) / 1000);
      res.setHeader("Retry-After", String(seconds));
      const wait = seconds < 90 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`;
      return next(new PublicError(429, "rate_limited", `Too many ${o.what}. Try again in ${wait}.`));
    }
    recent.push(now);
    hits.set(ip, recent);
    next();
  };
}
