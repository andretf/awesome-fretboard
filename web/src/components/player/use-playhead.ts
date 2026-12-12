import { useState } from "react";
import type { FretboardFrame } from "@/lib/alpha";
import type { PlayerPosition } from "./player-timeline";

function createPlayhead() {
  const initial: { position: PlayerPosition; frame: FretboardFrame } = {
    position: { time: 0, total: 0, tick: 0, tempo: 96 },
    frame: { barIndex: 0, notes: [], guideNotes: [] },
  };
  let snapshot = initial;
  const listeners = new Set<() => void>();
  const publish = (next: typeof snapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    position: () => snapshot.position,
    frame: () => snapshot.frame,
    initialPosition: () => initial.position,
    initialFrame: () => initial.frame,
    update(position: PlayerPosition, frame?: FretboardFrame) {
      publish({ position, frame: frame ?? snapshot.frame });
    },
    setFrame(frame: FretboardFrame) {
      publish({ ...snapshot, frame });
    },
    reset() {
      publish(initial);
    },
  };
}

export type Playhead = ReturnType<typeof createPlayhead>;

export function usePlayhead() {
  const [playhead] = useState(createPlayhead);
  return playhead;
}
