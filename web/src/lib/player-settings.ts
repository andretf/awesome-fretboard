import type { NoteLabels } from "./fretboard.ts";

export type PlayerSettings = {
  view: "2d" | "3d";
  showUpcomingNotes: boolean;
  labels: NoteLabels;
  speed: number;
  masterVolume: number;
  outputMode: "virtual" | "midi";
};

export const PLAYER_SETTINGS_KEY = "awesome-fretboard:player-settings";

export const DEFAULT_PLAYER_SETTINGS: PlayerSettings = {
  view: "3d",
  showUpcomingNotes: true,
  labels: "frets",
  speed: 1,
  masterVolume: 100,
  outputMode: "virtual",
};

const inRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;

// Invalid or missing fields fall back individually so one bad value doesn't discard every preference.
export function parsePlayerSettings(raw: string | null): PlayerSettings {
  const settings = { ...DEFAULT_PLAYER_SETTINGS };
  if (!raw) return settings;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return settings;
  }
  if (!data || typeof data !== "object") return settings;
  const saved = data as Record<string, unknown>;
  if (saved.view === "2d" || saved.view === "3d") settings.view = saved.view;
  if (typeof saved.showUpcomingNotes === "boolean") settings.showUpcomingNotes = saved.showUpcomingNotes;
  if (saved.labels === "frets" || saved.labels === "notes") settings.labels = saved.labels;
  if (inRange(saved.speed, 0.25, 1.5)) settings.speed = saved.speed;
  if (inRange(saved.masterVolume, 0, 100)) settings.masterVolume = saved.masterVolume;
  if (saved.outputMode === "virtual" || saved.outputMode === "midi") settings.outputMode = saved.outputMode;
  return settings;
}

// Storage can throw (privacy mode, quota, disabled cookies); the player should still work without it.
export function loadPlayerSettings(): PlayerSettings {
  try {
    return parsePlayerSettings(window.localStorage.getItem(PLAYER_SETTINGS_KEY));
  } catch {
    return { ...DEFAULT_PLAYER_SETTINGS };
  }
}

export function savePlayerSettings(settings: PlayerSettings) {
  try {
    window.localStorage.setItem(PLAYER_SETTINGS_KEY, JSON.stringify(settings));
  } catch { }
}
