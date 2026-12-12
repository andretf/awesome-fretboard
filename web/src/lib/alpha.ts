import type * as AlphaTab from "@coderline/alphatab";
import { distinctGuideNotes, resolveChord, type ActiveNote, type FingeredNote, type Fingering, type GuideNote } from "./fretboard.ts";
import { DEFAULT_TUNINGS, detectInstrument, type InstrumentKind } from "./instrument.ts";

export type AlphaModule = typeof AlphaTab;
export type Api = AlphaTab.AlphaTabApi;
export type Track = AlphaTab.model.Track;
export type Staff = AlphaTab.model.Staff;
export type Beat = AlphaTab.model.Beat;

declare global {
  interface Window {
    alphaTab?: AlphaModule;
  }
}

let enginePromise: Promise<AlphaModule> | undefined;

export function loadEngine(): Promise<AlphaModule> {
  enginePromise ??= new Promise((resolve, reject) => {
    if (window.alphaTab) return resolve(window.alphaTab);
    const script = document.createElement("script");
    script.src = "/alphatab/alphaTab.min.js";
    script.async = true;
    script.onload = () => window.alphaTab
      ? resolve(window.alphaTab)
      : reject(new Error("The score engine did not initialize. Reload the page to retry."));
    script.onerror = () => reject(new Error("Could not load the score engine. Reload the page to retry."));
    document.head.appendChild(script);
  });
  return enginePromise;
}

export function staffTuning(staff: Staff, kind: InstrumentKind = "acoustic"): number[] {
  return staff.tuning.length ? staff.tuning : DEFAULT_TUNINGS[kind];
}

export function staffInstrument(staff: Staff, model: AlphaModule["model"]) {
  const { track } = staff;
  const opening = staff.bars[0]?.voices[0]?.beats[0]?.automations.find((automation) => automation.type === model.AutomationType.Instrument);
  const program = opening ? opening.value : track.playbackInfo.program;
  return detectInstrument({ name: `${track.name} ${track.shortName}`, program, tuning: staff.tuning });
}

function noteSpelling(note: AlphaTab.model.Note, model: AlphaModule["model"]): { name: string; octave: number } {
  const key = note.beat.voice.bar.keySignature;
  const pitch = note.realValue;
  const chroma = ((pitch % 12) + 12) % 12;
  const degrees = [
    { name: "C", tone: 0 }, { name: "D", tone: 2 }, { name: "E", tone: 4 },
    { name: "F", tone: 5 }, { name: "G", tone: 7 }, { name: "A", tone: 9 }, { name: "B", tone: 11 },
  ];
  const order = key < 0 ? [6, 2, 5, 1, 4, 0, 3] : [3, 0, 4, 1, 5, 2, 6];
  // alphaTab's forced accidental modes preserve authored enharmonic spellings.
  const forced = ({
    [model.NoteAccidentalMode.Default]: undefined,
    [model.NoteAccidentalMode.ForceNone]: undefined,
    [model.NoteAccidentalMode.ForceNatural]: 0,
    [model.NoteAccidentalMode.ForceSharp]: 1,
    [model.NoteAccidentalMode.ForceDoubleSharp]: 2,
    [model.NoteAccidentalMode.ForceFlat]: -1,
    [model.NoteAccidentalMode.ForceDoubleFlat]: -2,
  })[note.accidentalMode];
  const candidates = degrees.flatMap((degree, index) => {
    const accidental = [0, 1, -1, 2, -2].find((offset) => (degree.tone + offset + 12) % 12 === chroma);
    if (accidental === undefined) return [];
    const keyOffset = order.slice(0, Math.abs(key)).includes(index) ? Math.sign(key) : 0;
    return [{ ...degree, accidental, inKey: accidental === keyOffset }];
  });
  const spelling = (forced === undefined ? undefined : candidates.find((candidate) => candidate.accidental === forced))
    ?? candidates.find((candidate) => candidate.inKey)
    ?? candidates.find((candidate) => candidate.accidental === (key < 0 ? -1 : 1))
    ?? candidates.find((candidate) => candidate.accidental === 0)
    ?? candidates[0];
  if (!spelling) throw new Error(`Cannot spell note pitch ${pitch} in key signature ${key}.`);
  const { name, tone, accidental } = spelling;
  return {
    name: name + (accidental < 0 ? "b".repeat(-accidental) : "#".repeat(accidental)),
    octave: Math.floor((pitch - tone - accidental) / 12) - 1,
  };
}

export function buildFingerings(staff: Staff, model: AlphaModule["model"], tuning = staffTuning(staff)): {
  beats: Map<number, Fingering>;
  bars: FingeredNote[][];
  inferred: boolean;
  unmapped: number;
  maxFret: number;
} {
  const beats = new Map<number, Fingering>();
  const bars: FingeredNote[][] = [];
  let previousFret = 5;
  let inferred = false;
  let unmapped = 0;
  let maxFret = 0;
  for (const bar of staff.bars) {
    const barNotes: FingeredNote[] = [];
    bars[bar.index] = barNotes;
    // Resolve voices together at each onset so simultaneous voices share string occupancy.
    const onsets = new Map<number, Beat[]>();
    for (const voice of bar.voices) {
      for (const beat of voice.beats) {
        const group = onsets.get(beat.playbackStart) ?? [];
        group.push(beat);
        onsets.set(beat.playbackStart, group);
      }
    }
    for (const [, group] of [...onsets].sort(([a], [b]) => a - b)) {
      const source = group.flatMap((beat) => beat.notes.map((note) => {
        const origin = note.slideOrigin;
        const originFingering = origin && beats.get(origin.beat.id)?.notes.find((candidate) => candidate.id === origin.id);
        return {
          id: note.id, string: note.string, fret: note.fret, pitch: note.realValue, spelling: noteSpelling(note, model),
          preferredString: originFingering?.string,
          isDead: note.isDead,
          isPalmMute: note.isPalmMute,
        };
      }));
      const fingering = resolveChord(source, tuning, staff.capo, previousFret);
      barNotes.push(...fingering.notes);
      inferred ||= fingering.notes.some((note) => note.inferred);
      unmapped += fingering.unmapped;
      maxFret = Math.max(maxFret, ...fingering.notes.map((note) => note.fret));
      if (fingering.notes.length) {
        previousFret = fingering.notes.reduce((sum, note) => sum + note.fret, 0) / fingering.notes.length;
      }
      for (const beat of group) {
        const ids = new Set(beat.notes.map((note) => note.id));
        beats.set(beat.id, { notes: fingering.notes.filter((note) => ids.has(note.id)), unmapped: 0 });
      }
    }
  }
  return { beats, bars, inferred, unmapped, maxFret };
}

export type FretboardFrame = { barIndex: number; notes: ActiveNote[]; guideNotes: GuideNote[] };

export type PracticeTimeline = {
  duration: number;
  activity: { start: number; end: number }[];
  bars: { barIndex: number; startTick: number; endTick: number; time: number }[];
};

export function buildPracticeTimeline(tickCache: AlphaTab.midi.MidiTickLookup, staff: Staff): PracticeTimeline {
  const timeline: PracticeTimeline = { duration: 0, activity: [], bars: [] };
  for (const bar of tickCache.masterBars) {
    const barTime = timeline.duration;
    const timeAtTick = (tick: number) => {
      let time = barTime;
      for (let i = 0; i < bar.tempoChanges.length; i++) {
        const change = bar.tempoChanges[i];
        const end = Math.min(tick, bar.tempoChanges[i + 1]?.tick ?? bar.end);
        // alphaTab uses 960 MIDI ticks per quarter note.
        if (end > change.tick) time += (end - change.tick) * 60_000 / (change.tempo * 960);
        if (end === tick) break;
      }
      return time;
    };
    let hasNotes = false;
    for (let slice = bar.firstBeat; slice; slice = slice.nextBeat) {
      if (!slice.highlightedBeats.some(({ beat }) => beat.voice.bar.staff === staff && beat.notes.length > 0)) continue;
      hasNotes = true;
      const start = timeAtTick(bar.start + slice.start);
      const end = timeAtTick(Math.min(bar.end, bar.start + slice.end));
      const previous = timeline.activity.at(-1);
      if (previous && start <= previous.end) previous.end = Math.max(previous.end, end);
      else if (end > start) timeline.activity.push({ start, end });
    }
    if (hasNotes) timeline.bars.push({ barIndex: bar.masterBar.index, startTick: bar.start, endTick: bar.end, time: barTime });
    timeline.duration = timeAtTick(bar.end);
  }
  return timeline;
}

function bendDisplacement(note: AlphaTab.model.Note, progress: number): number {
  const points = note.bendPoints;
  let value = note.bendOrigin?.bendPoints?.at(-1)?.value ?? 0;
  if (points?.length) {
    // alphaTab stores bend offsets on a 0-60 timeline and values in quarter tones.
    const offset = Math.max(0, Math.min(progress, 1)) * 60;
    value = points[0].value;
    for (let i = 1; i < points.length; i++) {
      const point = points[i];
      const previous = points[i - 1];
      if (offset < previous.offset) break;
      if (offset < point.offset) {
        value = previous.value + (point.value - previous.value) * (offset - previous.offset) / (point.offset - previous.offset);
        break;
      }
      value = point.value;
    }
  }
  return Math.min(0.9, Math.max(0, value) * 0.15);
}

function vibratoDisplacement(type: number, elapsedTicks: number): number {
  if (type === 0) return 0;
  const wide = type === 2;
  const amplitude = wide ? 0.12 : 0.06;
  const wavelength = wide ? 240 : 360;
  return Math.sin((elapsedTicks * 2 * Math.PI) / wavelength) * amplitude;
}

function slideFret(
  source: AlphaTab.model.Note,
  note: FingeredNote,
  fingerings: Map<number, Fingering>,
  progress: number,
  capo: number,
): number {
  const clamped = Math.max(0, Math.min(1, progress));
  const target = source.slideTarget && fingerings.get(source.slideTarget.beat.id)?.notes
    .find((candidate) => candidate.id === source.slideTarget?.id && candidate.string === note.string);
  if ((source.slideOutType === 1 || source.slideOutType === 2) && target && clamped > 0.5) {
    return note.fret + (target.fret - note.fret) * (clamped - 0.5) * 2;
  }
  if (source.slideInType && !source.slideOrigin && clamped < 0.25) {
    const start = source.slideInType === 1 ? Math.max(capo, note.fret - 3) : note.fret + 3;
    return start + (note.fret - start) * clamped * 4;
  }
  return note.fret;
}

/** Absolute tick where the string sounding `source` was last picked; legato notes keep their origin's pick. */
function pluckTick(source: AlphaTab.model.Note, onset: number): number {
  let root = source;
  for (let depth = 0; depth < 256; depth++) {
    const slide = root.slideOrigin?.slideOutType === 2 ? root.slideOrigin : null;
    const origin = root.tieOrigin ?? root.hammerPullOrigin ?? slide;
    if (!origin || origin === root) break;
    root = origin;
  }
  return onset - (source.beat.absolutePlaybackStart - root.beat.absolutePlaybackStart);
}

export function fretboardAtTick(
  tickCache: AlphaTab.midi.MidiTickLookup,
  fingerings: Map<number, Fingering>,
  tick: number,
  showCurrent: boolean,
  capo = 0,
): FretboardFrame | null {
  const bars = tickCache.masterBars;
  let low = 0;
  let high = bars.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const bar = bars[mid];
    if (tick < bar.start) {
      high = mid - 1;
    } else if (tick >= bar.end) {
      low = mid + 1;
    } else {
      const barIndex = bar.masterBar.index;
      const relativeTick = tick - bar.start;
      const guideWindow = Math.max(1, bar.masterBar.calculateDuration(false) / 2);
      const guideEnd = tick + guideWindow;
      const upcomingByStart = new Map<number, FingeredNote[]>();
      for (let index = mid; index < bars.length && bars[index].start <= guideEnd; index++) {
        const occurrence = bars[index];
        const seenBeats = new Set<number>();
        for (let future = occurrence.firstBeat; future && occurrence.start + future.start <= guideEnd; future = future.nextBeat) {
          for (const { beat, playbackStart } of future.highlightedBeats) {
            const onset = occurrence.start + playbackStart;
            // A carried-over highlight belongs to the occurrence where it started.
            if (playbackStart < 0 || onset < tick || onset > guideEnd || (showCurrent && onset === tick) || seenBeats.has(beat.id)) continue;
            seenBeats.add(beat.id);
            const resolved = fingerings.get(beat.id);
            if (!resolved?.notes.length) continue;
            const group = upcomingByStart.get(onset) ?? [];
            group.push(...resolved.notes);
            upcomingByStart.set(onset, group);
          }
        }
      }
      // Use the active slice, not the score cursor, which can span several slices.
      let slice = bar.firstBeat;
      while (slice && relativeTick >= slice.end) slice = slice.nextBeat;
      const notes: ActiveNote[] = [];
      if (showCurrent && slice && relativeTick >= slice.start) {
        for (const { beat, playbackStart } of slice.highlightedBeats) {
          const resolved = fingerings.get(beat.id);
          if (!resolved?.notes.length) continue;
          const range = tickCache.getRelativeBeatPlaybackRange(beat);
          const duration = range ? range.endTick - range.startTick : beat.playbackDuration;
          const progress = (relativeTick - playbackStart) / Math.max(1, duration);
          const elapsedTicks = relativeTick - playbackStart;
          for (const source of beat.notes) {
            const note = resolved.notes.find((note) => note.id === source.id);
            if (note) {
              const vibrato = Math.max(source.vibrato, beat.vibrato);
              notes.push({
                ...note,
                bend: bendDisplacement(source, progress),
                vibrato: vibratoDisplacement(vibrato, elapsedTicks),
                displayFret: slideFret(source, note, fingerings, progress, capo),
                glow: 1 - Math.max(0, Math.min(1, progress)),
                pluckTick: pluckTick(source, bar.start + playbackStart),
              });
            }
          }
        }
      }
      const bassmostString = Math.min(...notes.map((note) => note.string));
      for (const note of notes) {
        if (note.bend && note.string > bassmostString) note.bend = -note.bend;
      }
      const upcoming = [...upcomingByStart].sort(([a], [b]) => a - b)
        .flatMap(([onset, group]) => group.map((note) => ({ ...note, lead: (onset - tick) / guideWindow })));
      return { barIndex, notes, guideNotes: distinctGuideNotes(upcoming, notes) };
    }
  }
  const last = bars.at(-1);
  return last && tick === last.end ? { barIndex: last.masterBar.index, notes: [], guideNotes: [] } : null;
}

export const DEMO = String.raw`\title "The open road"
\subtitle "An original practice study"
\artist "Awesome Fretboard sessions"
\tempo 96
\instrument 25
\tuning E4 B3 G3 D3 A2 E2
.
:8 0.6 3.6 2.5 0.4 2.4 0.3 2.3 0.2 |
1.2 0.1 3.1 0.1 1.2 0.3 2.4 0.4 |
0.5 2.5 3.5 2.4 0.3 2.3 1.2 0.1 |
:4 (0.6 2.5 2.4 0.3 0.2 0.1) r :2 (0.6 2.5 2.4 0.3 0.2 0.1) |
:8 3.6 2.5 0.4 0.3 3.2 3.1 3.2 0.3 |
0.5 2.4 2.3 1.2 0.1 1.2 2.3 2.4 |
0.6 2.6 3.6 0.5 2.5 0.4 2.4 0.3 |
:1 (0.6 2.5 2.4 0.3 0.2 0.1)`;
