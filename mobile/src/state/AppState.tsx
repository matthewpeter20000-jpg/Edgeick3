import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { loadQueue, saveQueue } from "../data/queue";
import { DEFAULTS, loadSettings, saveSetting, type Settings } from "../data/settings";
import { newId } from "../lib/id";
import type { QueueItem } from "../types";

export const MAX_MATCHES = 25;

interface State {
  ready: boolean;
  /** Set when the phone's storage could not be read or written */
  storageError: string | null;
  queue: QueueItem[];
  /** Adds what fits and returns how many did */
  addMatches: (items: Omit<QueueItem, "id">[]) => number;
  updateMatch: (id: string, item: Omit<QueueItem, "id">) => void;
  removeMatch: (id: string) => void;
  clearQueue: () => void;
  settings: Settings;
  setSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
}

const Context = createContext<State | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const latest = useRef<QueueItem[]>([]);
  /** Writes run one after another, so a slow one can never overwrite a newer one. */
  const writes = useRef<Promise<void>>(Promise.resolve());

  const failed = useCallback((e: unknown) => {
    console.error(e);
    setStorageError("Your phone could not save this. Free up some storage and try again.");
  }, []);

  useEffect(() => {
    Promise.all([loadQueue(), loadSettings()])
      .then(([q, s]) => {
        latest.current = q;
        setQueue(q);
        setSettings(s);
      })
      .catch(failed)
      .finally(() => setReady(true));
  }, [failed]);

  const change = useCallback(
    (next: QueueItem[]) => {
      latest.current = next;
      setQueue(next);
      writes.current = writes.current.then(() => saveQueue(next)).then(() => setStorageError(null), failed);
    },
    [failed],
  );

  const value = useMemo<State>(
    () => ({
      ready,
      storageError,
      queue,
      addMatches(items) {
        const room = items.slice(0, Math.max(0, MAX_MATCHES - latest.current.length));
        if (room.length) change([...latest.current, ...room.map((i) => ({ ...i, id: newId() }))]);
        return room.length;
      },
      updateMatch: (id, item) => change(latest.current.map((m) => (m.id === id ? { ...item, id } : m))),
      removeMatch: (id) => change(latest.current.filter((m) => m.id !== id)),
      clearQueue: () => change([]),
      settings,
      setSetting(key, v) {
        setSettings((s) => ({ ...s, [key]: v }));
        writes.current = writes.current.then(() => saveSetting(key, v)).then(() => setStorageError(null), failed);
      },
    }),
    [ready, storageError, queue, settings, change, failed],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useApp(): State {
  const s = useContext(Context);
  if (!s) throw new Error("useApp needs AppStateProvider");
  return s;
}
