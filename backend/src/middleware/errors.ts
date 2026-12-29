import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { PublicError } from "../lib/errors.js";

export const notFound: RequestHandler = (_req, _res, next) =>
  next(new PublicError(404, "not_found", "No such address on this server."));

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    const issue = err.issues[0];
    const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
    res.status(400).json({
      error: { code: "invalid_request", message: `${where}${issue?.message ?? "Invalid request"}` },
    });
    return;
  }
  if (err instanceof PublicError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  const status = (err as { status?: number }).status;
  if (status === 413) {
    res.status(413).json({
      error: { code: "too_large", message: "Those images are too large. Send fewer at a time." },
    });
    return;
  }
  if (status === 400) {
    res.status(400).json({ error: { code: "invalid_request", message: "The request is not valid JSON." } });
    return;
  }
  // Details stay in the server log: upstream messages can carry request data.
  console.error(err);
  res.status(500).json({ error: { code: "internal", message: "The server hit an unexpected error." } });
};
