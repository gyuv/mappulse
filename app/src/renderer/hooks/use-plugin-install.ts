import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { api, onEvent } from "@/lib/wails";
import type { InstallProgressEvent } from "@/lib/wails";

/**
 * In-app plugin downloads. State lives at module level (not in a component),
 * so a download keeps running and its progress keeps updating when the user
 * leaves Settings and comes back; the toast on completion fires either way.
 */
export interface InstallState {
  phase: InstallProgressEvent["phase"];
  received: number;
  /** 0 until the size is known. */
  total: number;
  message?: string;
}

const states = new Map<string, InstallState>();
const listeners = new Set<() => void>();
const doneListeners = new Set<() => void>();
let snapshot: ReadonlyMap<string, InstallState> = new Map();
let subscribed = false;

function publish() {
  snapshot = new Map(states);
  for (const l of listeners) l();
}

/** Subscribe to the progress event once, for the life of the window. */
function ensureSubscribed() {
  if (subscribed) return;
  subscribed = true;
  onEvent("plugins:install-progress", (raw) => {
    const e = raw as InstallProgressEvent | null;
    if (!e || typeof e.id !== "string") return;
    // done/error are settled by the invoke promise in startInstall().
    if (e.phase === "done" || e.phase === "error") return;
    states.set(e.id, { phase: e.phase, received: e.received, total: e.total });
    publish();
  });
}

export const isInstalling = (s: InstallState | undefined) =>
  !!s && s.phase !== "done" && s.phase !== "error";

/** Start downloading a plugin. Resolves when it is ready; never rejects. */
export async function startInstall(id: string, name: string): Promise<void> {
  ensureSubscribed();
  if (isInstalling(states.get(id))) return;
  states.set(id, { phase: "prepare", received: 0, total: 0 });
  publish();
  try {
    await api.installPlugin(id);
    states.delete(id);
    publish();
    toast.success(`${name} is ready`);
    for (const l of doneListeners) l();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    states.set(id, { phase: "error", received: 0, total: 0, message });
    publish();
    toast.error(message);
  }
}

/** Called after any install finishes, so lists can refetch. */
export function onInstallDone(cb: () => void): () => void {
  doneListeners.add(cb);
  return () => doneListeners.delete(cb);
}

export function usePluginInstalls(): ReadonlyMap<string, InstallState> {
  ensureSubscribed();
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => snapshot
  );
}
