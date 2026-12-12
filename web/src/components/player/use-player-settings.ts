import { useSyncExternalStore } from "react";
import {
  DEFAULT_PLAYER_SETTINGS,
  loadPlayerSettings,
  savePlayerSettings,
  type PlayerSettings,
} from "@/lib/player-settings";

let current: PlayerSettings | null = null;
const listeners = new Set<() => void>();

export function getPlayerSettings() {
  return (current ??= loadPlayerSettings());
}

export function updatePlayerSettings(patch: Partial<PlayerSettings>) {
  current = { ...getPlayerSettings(), ...patch };
  savePlayerSettings(current);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// The server snapshot keeps hydration consistent; saved values apply right after.
export function usePlayerSettings() {
  return useSyncExternalStore(
    subscribe,
    getPlayerSettings,
    () => DEFAULT_PLAYER_SETTINGS,
  );
}
