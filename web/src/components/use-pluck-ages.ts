import { useEffect, useRef, useState } from "react";
import { PLUCK_SECONDS, type ActiveNote } from "@/lib/fretboard";

/** Seconds since each sounding string (by string number) was last picked, refreshed every animation frame while ringing. */
export function usePluckAges(notes: ActiveNote[]): Map<number, number> {
  const [ages, setAges] = useState<Map<number, number>>(() => new Map());
  const latest = useRef(notes);
  useEffect(() => {
    latest.current = notes;
  }, [notes]);
  useEffect(() => {
    const starts = new Map<number, { tick: number; at: number }>();
    let frame = 0;
    const step = (time: number) => {
      const next = new Map<number, number>();
      const sounding = new Set<number>();
      for (const note of latest.current) {
        if (note.pluckTick === undefined) continue;
        sounding.add(note.string);
        let start = starts.get(note.string);
        if (start?.tick !== note.pluckTick) starts.set(note.string, (start = { tick: note.pluckTick, at: time }));
        const age = (time - start.at) / 1000;
        if (age < PLUCK_SECONDS) next.set(note.string, age);
      }
      for (const string of starts.keys()) if (!sounding.has(string)) starts.delete(string);
      setAges((previous) => (previous.size || next.size ? next : previous));
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, []);
  return ages;
}
