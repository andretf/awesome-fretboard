export const STANDARD_TUNING = [64, 59, 55, 50, 45, 40];
export const DEFAULT_FRETS = 24;

export type SourceNote = {
  id: number;
  string: number;
  fret: number;
  pitch: number;
  spelling?: { name: string; octave: number };
  preferredString?: number;
  isDead?: boolean;
  isPalmMute?: boolean;
};

export type FingeredNote = SourceNote & { inferred: boolean };
/** Bend in string spacings; positive is toward the bass edge of the neck. */
/** `pluckTick` changes only when the string is picked again, so legato notes keep ringing from their origin. */
export type ActiveNote = FingeredNote & { bend: number; vibrato: number; displayFret?: number; glow: number; pluckTick?: number };
/** `lead` is how far ahead the onset is within the guide window: 0 sounds now, 1 is the far edge. */
export type GuideNote = FingeredNote & { lead: number };
export type Fingering = { notes: FingeredNote[]; unmapped: number };
export type NoteLabels = "frets" | "notes";

function smoothstep(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

/** Grows continuously as the onset approaches, so markers never jump between sizes. */
export function guideMarkerScale(note: Pick<GuideNote, "lead">): number {
  return 0.5 + 0.5 * smoothstep(1 - note.lead);
}

/** Fades markers in as they enter the far edge of the guide window instead of popping in. */
export function guideMarkerOpacity(note: Pick<GuideNote, "lead">): number {
  return smoothstep((1 - note.lead) / 0.2);
}

export const FRET_LIGHT_HALF_LANE = 0.42;

/** Seconds a picked string keeps visibly vibrating. */
export const PLUCK_SECONDS = 1.6;

/** Displacement, in string spacings, of a picked string's midpoint `seconds` after the pick. */
export function pluckDisplacement(note: Pick<ActiveNote, "string" | "isDead" | "isPalmMute">, seconds: number): { amplitude: number; offset: number } {
  if (seconds < 0 || seconds >= PLUCK_SECONDS) return { amplitude: 0, offset: 0 };
  const [peak, decay] = note.isDead ? [0.03, 0.04] : note.isPalmMute ? [0.04, 0.1] : [0.07, 0.4];
  const treble = note.string <= 3;
  const amplitude = peak * (treble ? 0.6 : 0.85) * Math.exp(-seconds / decay);
  // Keep the rate within a 60 Hz display's visible range; thinner strings shimmer faster.
  const hertz = treble ? 30 - (note.string - 1) * 0.25 : 31 - Math.min(7, note.string - 1);
  return { amplitude, offset: amplitude * Math.cos(2 * Math.PI * hertz * seconds) };
}

export function activeFretSpaces(notes: ActiveNote[], capo: number, frets: number) {
  const spaces = new Map<string, { fret: number; string: number; glow: number }>();
  for (const note of notes) {
    const fret = Math.round(Math.min(frets, note.displayFret ?? note.fret));
    const key = `${fret}:${note.string}`;
    if (fret > capo) spaces.set(key, { fret, string: note.string, glow: Math.max(note.glow, spaces.get(key)?.glow ?? 0) });
  }
  return [...spaces.values()];
}

export function distinctGuideNotes<T extends FingeredNote>(upcoming: T[], currentNotes: FingeredNote[]): T[] {
  const position = ({ string, fret, isDead, isPalmMute }: FingeredNote) => `${string}:${fret}:${!!isDead}:${!!isPalmMute}`;
  const seen = new Set(currentNotes.map(position));
  return upcoming.filter((note) => {
    const key = position(note);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function noteName(pitch: number, octave = false): string {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  return names[((pitch % 12) + 12) % 12] + (octave ? Math.floor(pitch / 12) - 1 : "");
}

export function fretboardLabel(note: FingeredNote, labels: NoteLabels): string {
  if (note.isDead) return "X";
  return labels === "frets" ? String(note.fret) : spelledNoteName(note);
}

export function spelledNoteName(note: SourceNote, octave = false): string {
  return note.spelling
    ? note.spelling.name + (octave ? note.spelling.octave : "")
    : noteName(note.pitch, octave);
}

export function fretPosition(fret: number, frets = DEFAULT_FRETS): number {
  return (1 - 2 ** (-fret / 12)) / (1 - 2 ** (-frets / 12));
}

export function markerPosition(fret: number, frets = DEFAULT_FRETS): number {
  if (!Number.isInteger(fret)) {
    const lower = Math.floor(fret);
    const fraction = fret - lower;
    return markerPosition(lower, frets) * (1 - fraction) + markerPosition(lower + 1, frets) * fraction;
  }
  return fret === 0 ? -0.025 : (fretPosition(fret - 1, frets) + fretPosition(fret, frets)) / 2;
}

// A bounded beam keeps chords playable (one note per string) without exponential search.
export function resolveChord(
  input: SourceNote[],
  tuning: readonly number[],
  capo = 0,
  previousFret = 5,
): Fingering {
  type State = { notes: FingeredNote[]; used: Set<number>; cost: number };
  let states: State[] = [{ notes: [], used: new Set(), cost: 0 }];
  const ordered = [...input].sort((a, b) => Number(b.fret >= 0 && b.string > 0) - Number(a.fret >= 0 && a.string > 0));
  for (const note of ordered) {
    const explicit = Number.isInteger(note.string) && note.string > 0 &&
      note.string <= tuning.length && Number.isInteger(note.fret) && note.fret >= 0;
    const candidates: FingeredNote[] = explicit
      ? [{ ...note, fret: note.fret + capo, inferred: false }]
      : tuning.flatMap((openPitch, index) => {
        const fret = note.pitch - openPitch;
        return Number.isInteger(fret) && fret >= capo && fret <= DEFAULT_FRETS
          ? [{ ...note, string: tuning.length - index, fret, inferred: true }]
          : [];
      });
    const next: State[] = [];
    for (const state of states) {
      next.push({ ...state, cost: state.cost + 10_000 });
      for (const candidate of candidates) {
        if (state.used.has(candidate.string)) continue;
        const fretted = [...state.notes, candidate].filter((n) => n.fret > capo);
        const span = fretted.length > 1
          ? Math.max(...fretted.map((n) => n.fret)) - Math.min(...fretted.map((n) => n.fret))
          : 0;
        next.push({
          notes: [...state.notes, candidate],
          used: new Set([...state.used, candidate.string]),
          cost: state.cost + (candidate.inferred
            ? Math.abs(candidate.fret - previousFret) + span * 3 + (note.preferredString && candidate.string !== note.preferredString ? 100 : 0)
            : 0),
        });
      }
    }
    states = next.sort((a, b) => a.cost - b.cost).slice(0, 64);
  }
  const notes = states[0].notes;
  return { notes, unmapped: input.length - notes.length };
}

export function formatTime(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
