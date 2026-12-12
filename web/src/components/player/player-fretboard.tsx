"use client";

import dynamic from "next/dynamic";
import { useMemo, useSyncExternalStore } from "react";
import Fretboard2D, { type FretboardProps } from "../fretboard-2d";
import type { Playhead } from "./use-playhead";

const Fretboard3D = dynamic(() => import("../fretboard-3d"), {
  ssr: false,
  loading: () => (
    <div className="grid h-72 place-items-center p-10 text-center text-xs text-muted">
      Preparing your 3D fretboard...
    </div>
  ),
});

export function PlayerFretboard({
  view,
  fretboardProps,
  playhead,
  bars,
  loading,
  source,
  showUpcomingNotes,
  audioProgress,
  inferred,
  fallbackTuning,
  unmapped,
  instrumentLabel,
}: {
  view: "2d" | "3d";
  fretboardProps: Omit<FretboardProps, "notes" | "guideNotes">;
  playhead: Playhead;
  bars: number;
  loading: boolean;
  source: string;
  showUpcomingNotes: boolean;
  audioProgress?: string;
  inferred: boolean;
  fallbackTuning: boolean;
  unmapped: number;
  instrumentLabel: string;
}) {
  const frame = useSyncExternalStore(
    playhead.subscribe,
    playhead.frame,
    playhead.initialFrame,
  );
  const board = useMemo(
    () => ({
      ...fretboardProps,
      notes: frame.notes,
      guideNotes: showUpcomingNotes ? frame.guideNotes : [],
    }),
    [fretboardProps, frame, showUpcomingNotes],
  );
  return (
    <>
      <div className="relative border-y border-[#27362b] bg-[#111b18]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-7 pt-3 text-[9px] font-medium tracking-wide text-[#a6b6a4] max-md:px-4">
          <span className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="size-2.5 rounded-full bg-[#c0f6a5] ring-2 ring-[#c0f6a5]/30"
            />
            Playing now
          </span>
          {showUpcomingNotes && (
            <span className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="size-2.5 rounded-full bg-[#f3bf77] ring-2 ring-[#f3bf77]/30"
              />
              Coming next
            </span>
          )}
          <span className="ml-auto tracking-wide text-[#6b816e] max-md:text-[7px]">
            BAR{" "}
            <strong className="text-[11px] font-medium text-[#c3d6ba] max-md:text-[7px]">
              {String(frame.barIndex + 1).padStart(2, "0")}
            </strong>{" "}
            / {String(bars).padStart(2, "0")}
          </span>
        </div>
        {view === "2d" ? (
          <Fretboard2D {...board} />
        ) : (
          <Fretboard3D {...board} />
        )}
        {loading && (
          <div className="score-loading" aria-hidden="true">
            <div className="score-loading-strings">
              {Array.from({ length: 6 }, (_, i) => (
                <span
                  key={i}
                  style={{
                    animationDelay: `${i * 0.11}s`,
                    height: `${1 + i * 0.45}px`,
                  }}
                />
              ))}
            </div>
            <div className="score-loading-card">
              <span className="score-loading-eq">
                <i />
                <i />
                <i />
                <i />
                <i />
              </span>
              <strong>Tuning up your score</strong>
              <small>{audioProgress ?? source}</small>
              <span className="score-loading-bar" />
            </div>
          </div>
        )}
      </div>

      {(inferred || fallbackTuning || unmapped > 0) && (
        <div
          className="bg-[#262b1a] px-7 py-3 text-[11px] leading-7 text-[#c3cc9f] max-md:px-4 max-md:text-[10px]"
          role="status"
        >
          {inferred &&
            "Some positions are suggested fingerings, not authored tablature. "}
          {fallbackTuning &&
            `No string tuning was supplied; using standard ${instrumentLabel.toLowerCase()} tuning. `}
          {unmapped > 0 &&
            `${unmapped} note(s) cannot be placed on this fretboard and will play without markers.`}
        </div>
      )}
    </>
  );
}
