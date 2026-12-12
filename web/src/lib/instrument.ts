import { STANDARD_TUNING } from "./fretboard.ts";

export type InstrumentKind = "acoustic" | "classical" | "electric" | "bass" | "ukulele" | "banjo";
export type DetectionSource = "name" | "program" | "tuning" | "default";

export type InstrumentInfo = {
  name: string;
  program: number;
  tuning: readonly number[];
};

export type InstrumentSpec = {
  label: string;
  scaleInches: number;
  frets: number;
  // Fret where the neck heel meets the body.
  joinFret: number;
};

export const INSTRUMENT_KINDS: InstrumentKind[] = ["acoustic", "classical", "electric", "bass", "ukulele", "banjo"];

export const INSTRUMENT_SPECS: Record<InstrumentKind, InstrumentSpec> = {
  acoustic: { label: "Acoustic guitar", scaleInches: 25.4, frets: 24, joinFret: 14 },
  classical: { label: "Classical guitar", scaleInches: 25.6, frets: 24, joinFret: 12 },
  electric: { label: "Electric guitar", scaleInches: 25.5, frets: 24, joinFret: 21 },
  bass: { label: "Bass guitar", scaleInches: 34, frets: 24, joinFret: 18 },
  ukulele: { label: "Ukulele", scaleInches: 15, frets: 18, joinFret: 14 },
  banjo: { label: "Banjo", scaleInches: 26.25, frets: 22, joinFret: 21 },
};

// Highest string first, matching alphaTab's staff.tuning order.
export const DEFAULT_TUNINGS: Record<InstrumentKind, number[]> = {
  acoustic: STANDARD_TUNING,
  classical: STANDARD_TUNING,
  electric: STANDARD_TUNING,
  bass: [43, 38, 33, 28],
  ukulele: [69, 64, 60, 67],
  banjo: [62, 59, 55, 50, 67],
};

const NAME_RULES: [RegExp, InstrumentKind][] = [
  [/\bbass\b|\bbajo\b|\bbaixo\b|\bbasse\b/i, "bass"],
  [/\bu(ke|kulele|kelele)\b/i, "ukulele"],
  [/\bbanjo\b/i, "banjo"],
  [/classical|nylon|spanish|cl[aá]ssic|\bflamenco\b|gitarre klassisch/i, "classical"],
  [/acoustic|ac\.?\s*gu?i?t|steel|\bac\.?gtr\b|\bacou\b|\bwestern\b|\bdreadnought\b|viol[aã]o/i, "acoustic"],
  [/electric|\bel(ec)?\.?\s*gu?i?t|\begtr?\b|distort|overdrive|\bdist\b|\bclean\b|\bjazz guitar\b|\bstrat|\btele|\bles paul/i, "electric"],
];

// General MIDI program numbers are 0-based here, as alphaTab stores them.
function kindFromProgram(program: number): InstrumentKind | null {
  if (program === 24) return "classical";
  if (program === 25) return "acoustic";
  if (program >= 26 && program <= 31) return "electric";
  if (program >= 32 && program <= 39) return "bass";
  if (program === 105) return "banjo";
  return null;
}

function kindFromTuning(tuning: readonly number[]): InstrumentKind | null {
  if (!tuning.length) return null;
  const lowest = Math.min(...tuning);
  // alphaTab orders tuning from the highest string; a banjo's short 5th string is a high drone.
  const fifth = tuning[tuning.length - 1];
  if (tuning.length === 5 && fifth >= 62 && Math.min(...tuning.slice(0, 4)) < fifth) return "banjo";
  // Extended-range guitars reach F#1 (30); basses sit at E1 (28) or lower.
  if (lowest <= 29) return "bass";
  if (tuning.length === 4 && lowest >= 55) return "ukulele";
  return null;
}

export function detectInstrument({ name, program, tuning }: InstrumentInfo): { kind: InstrumentKind; source: DetectionSource } {
  for (const [pattern, kind] of NAME_RULES) {
    if (pattern.test(name)) return { kind, source: "name" };
  }
  const fromTuning = kindFromTuning(tuning);
  const fromProgram = kindFromProgram(program);
  // A guitar patch is often left on bass or uke parts, so a clearly incompatible tuning wins.
  if (fromProgram && !(fromTuning && fromProgram !== "bass" && fromTuning !== fromProgram)) return { kind: fromProgram, source: "program" };
  if (fromTuning) return { kind: fromTuning, source: "tuning" };
  return { kind: "acoustic", source: "default" };
}
