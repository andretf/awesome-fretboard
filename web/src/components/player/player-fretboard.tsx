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
  loadingDetail,
  showUpcomingNotes,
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
  loadingDetail: string;
  showUpcomingNotes: boolean;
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
          <div
            className="absolute inset-0 z-5 grid animate-score-fade-in place-items-center overflow-hidden bg-[radial-gradient(ellipse_at_center,#111b18f2_0%,#0c1411e6_70%)] backdrop-blur-[3px] motion-reduce:[animation-duration:3s]"
            aria-hidden="true"
          >
            <div className="absolute inset-x-0 inset-y-[18%] flex flex-col justify-between">
              {Array.from({ length: 6 }, (_, i) => (
                <span
                  key={i}
                  className="block w-full origin-center animate-score-pluck bg-[linear-gradient(90deg,transparent,#c0efa5aa_20%,var(--color-accent)_50%,#c0efa5aa_80%,transparent)] opacity-55 shadow-[0_0_10px_#c0efa555] motion-reduce:[animation-duration:3s]"
                  style={{
                    animationDelay: `${i * 0.11}s`,
                    height: `${1 + i * 0.45}px`,
                  }}
                />
              ))}
            </div>
            <div className="relative flex min-w-[260px] flex-col items-center gap-2.5 rounded-[10px] border border-[#4b6a3a] bg-[#152117ee] px-9 pt-6 pb-5 text-center shadow-[0_0_0_6px_#c0efa50d,0_18px_50px_#000a,0_0_40px_#c0efa522]">
              <span className="inline-flex h-[26px] items-end gap-1 *:block *:h-full *:w-[5px] *:origin-bottom *:animate-score-eq *:rounded-[1px] *:bg-accent motion-reduce:*:[animation-duration:3s]">
                {["0s", "-0.6s", "-0.3s", "-0.7s", "-0.15s"].map((delay) => (
                  <i key={delay} style={{ animationDelay: delay }} />
                ))}
              </span>
              <strong className="text-[20px] font-semibold tracking-[0.3px] text-accent [text-shadow:0_0_18px_#c0efa566]">
                Tuning up your score
              </strong>
              <small className="max-w-[280px] truncate text-[10px] tracking-[1.4px] text-[#8fa886] uppercase">
                {loadingDetail}
              </small>
              <span className="relative mt-1.5 block h-[3px] w-full overflow-hidden rounded-xs bg-[#2a3a27] after:absolute after:inset-y-0 after:w-2/5 after:animate-score-slide after:rounded-xs after:bg-accent after:shadow-[0_0_10px_var(--color-accent)] motion-reduce:after:[animation-duration:3s]" />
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
