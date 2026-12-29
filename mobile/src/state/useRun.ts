import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { ApiError, api } from "../data/api";
import { loadRun, saveRun } from "../data/runs";
import type { Run } from "../types";
import { useApp } from "./AppState";

const POLL_MS = 3000;

/**
 * A run from the phone's database. While the server is still working it asks for progress every
 * few seconds, pauses when the app is in the background, and catches up on return.
 */
export function useRun(id: string) {
  const { settings, ready } = useApp();
  const [run, setRun] = useState<Run | null>(null);
  const [missing, setMissing] = useState(false);
  const [offline, setOffline] = useState<string | null>(null);
  const server = useRef(settings);
  server.current = settings;

  useEffect(() => {
    if (!ready) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: Run | null = null;
    let failures = 0;
    let busy = false;

    const store = async (next: Run) => {
      current = next;
      if (!stopped) setRun(next);
      if (next.status !== "running") await saveRun(next);
    };

    const poll = async () => {
      clearTimeout(timer);
      if (stopped || busy || current?.status !== "running" || AppState.currentState === "background") return;
      busy = true;
      try {
        await store(await api.getRun(server.current, id));
        failures = 0;
        if (!stopped) setOffline(null);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404 && current) {
          await store({ ...current, status: "failed", error: `${e.message} Start the analysis again.` });
        } else {
          failures++;
          if (!stopped) setOffline(e instanceof Error ? e.message : "Could not reach the server.");
        }
      } finally {
        busy = false;
      }
      if (!stopped && current?.status === "running") {
        timer = setTimeout(poll, Math.min(30_000, POLL_MS * 2 ** Math.min(failures, 4)));
      }
    };

    loadRun(id)
      .then((r) => {
        if (stopped) return;
        if (!r) return setMissing(true);
        current = r;
        setRun(r);
        void poll();
      })
      .catch(() => !stopped && setMissing(true));

    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void poll();
    });
    return () => {
      stopped = true;
      clearTimeout(timer);
      sub.remove();
    };
  }, [id, ready]);

  const cancel = useCallback(() => api.cancelRun(server.current, id), [id]);
  return { run, missing, offline, cancel };
}
