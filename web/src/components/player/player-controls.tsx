"use client";

import { useEffect, useId, useRef, type RefObject } from "react";
import type { Staff, Track } from "@/lib/alpha";
import {
  INSTRUMENT_SPECS,
  type DetectionSource,
  type InstrumentKind,
} from "@/lib/instrument";
import { noteName, type NoteLabels } from "@/lib/fretboard";
import { Icon } from "./player-icon";
import { PlayerBodySelector } from "./player-body-selector";
import { PlayerTrackSelector } from "./player-track-selector";

type OutputMode = "virtual" | "midi";

function PanKnob({
  name,
  pan,
  setPan,
}: {
  name: string;
  pan: number;
  setPan: (pan: number) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const drag = useRef<{ pointerId: number; y: number; pan: number } | null>(
    null,
  );
  const side = pan < 0 ? "left" : "right";

  return (
    <label className="flex items-center gap-1">
      <span>Pan</span>
      <span
        className="relative grid size-8 shrink-0 touch-none cursor-ns-resize place-items-center rounded-full focus-within:ring-2 focus-within:ring-[#a8ca8c]"
        title="Drag up for right, down for left"
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return;
          event.preventDefault();
          input.current?.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointerId: event.pointerId, y: event.clientY, pan };
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start || start.pointerId !== event.pointerId) return;
          const next = start.pan + Math.round((start.y - event.clientY) * 2);
          setPan(Math.max(-100, Math.min(100, next)));
        }}
        onLostPointerCapture={(event) => {
          if (drag.current?.pointerId === event.pointerId) drag.current = null;
        }}
      >
        <input
          ref={input}
          type="range"
          min="-100"
          max="100"
          value={pan}
          aria-label={`Pan ${name}`}
          aria-valuetext={pan === 0 ? "Center" : `${Math.abs(pan)}% ${side}`}
          className="pointer-events-none sr-only"
          onChange={(event) => setPan(Number(event.target.value))}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none relative size-7 rounded-full border border-[#668259] bg-[#283a29]"
          style={{ transform: `rotate(${pan * 1.35}deg)` }}
        >
          <span className="absolute left-1/2 top-0.5 h-2 w-0.5 -translate-x-1/2 rounded-full bg-[#b9dd9e]" />
        </span>
      </span>
      <span className="w-7 text-right tabular-nums" aria-hidden="true">
        {pan === 0 ? "C" : `${Math.abs(pan)}${pan < 0 ? "L" : "R"}`}
      </span>
    </label>
  );
}

function positionPopover(button: HTMLButtonElement, popover: HTMLElement) {
  const margin = 16;
  const gap = 8;
  const anchor = button.getBoundingClientRect();
  const viewportWidth = document.documentElement.clientWidth;
  if (
    anchor.bottom <= 0 ||
    anchor.top >= window.innerHeight ||
    anchor.right <= 0 ||
    anchor.left >= viewportWidth
  ) {
    popover.hidePopover();
    return;
  }
  const below = window.innerHeight - anchor.bottom - gap - margin;
  const above = anchor.top - gap - margin;
  const openBelow = below >= above;

  popover.style.maxHeight = `${Math.max(0, openBelow ? below : above)}px`;
  popover.style.top = openBelow ? `${anchor.bottom + gap}px` : "auto";
  popover.style.bottom = openBelow
    ? "auto"
    : `${window.innerHeight - anchor.top + gap}px`;
  popover.style.right = `${Math.max(
    margin,
    Math.min(
      viewportWidth - anchor.right,
      viewportWidth - popover.offsetWidth - margin,
    ),
  )}px`;
}

export function PlayerControls({
  title,
  artist,
  source,
  tempo,
  tracks,
  allTracks,
  staves,
  selectedTrack,
  selectedStaff,
  instrumentChoice,
  detected,
  outputMode,
  masterVolume,
  midiReady,
  loading,
  ready,
  playing,
  speed,
  muted,
  solo,
  volumes,
  pans,
  view,
  showUpcomingNotes,
  labels,
  instrumentLabel,
  tuning,
  capo,
  available,
  staffRef,
  selectTrack,
  activateStaff,
  setPlaybackMode,
  setMasterVolume,
  toggleTrack,
  setTrackVolume,
  setTrackPan,
  setView,
  setShowUpcomingNotes,
  setLabels,
  setSpeed,
  togglePlayback,
  restart,
}: {
  title: string;
  artist: string;
  source: string;
  tempo: number;
  tracks: Track[];
  allTracks: Track[];
  staves: Staff[];
  selectedTrack: number;
  selectedStaff: number;
  instrumentChoice: InstrumentKind | "auto";
  detected: { kind: InstrumentKind; source: DetectionSource };
  outputMode: OutputMode;
  masterVolume: number;
  midiReady: boolean;
  loading: boolean;
  ready: boolean;
  playing: boolean;
  speed: number;
  muted: ReadonlySet<number>;
  solo: ReadonlySet<number>;
  volumes: Readonly<Record<number, number>>;
  pans: Readonly<Record<number, number>>;
  view: "2d" | "3d";
  showUpcomingNotes: boolean;
  labels: NoteLabels;
  instrumentLabel: string;
  tuning: number[];
  capo: number;
  available: boolean;
  staffRef: RefObject<Staff | null>;
  selectTrack: (index: number) => void;
  activateStaff: (staff: Staff, choice?: InstrumentKind | "auto") => void;
  setPlaybackMode: (mode: OutputMode) => void;
  setMasterVolume: (volume: number) => void;
  toggleTrack: (index: number, kind: "mute" | "solo") => void;
  setTrackVolume: (index: number, volume: number) => void;
  setTrackPan: (index: number, pan: number) => void;
  setView: (view: "2d" | "3d") => void;
  setShowUpcomingNotes: (show: boolean) => void;
  setLabels: (labels: NoteLabels) => void;
  setSpeed: (speed: number) => void;
  togglePlayback: () => void;
  restart: () => void;
}) {
  const settingsId = useId();
  const speedId = useId();
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  const speedButtonRef = useRef<HTMLButtonElement>(null);
  const speedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const reposition = () => {
      for (const [button, popover] of [
        [settingsButtonRef.current, settingsRef.current],
        [speedButtonRef.current, speedRef.current],
      ] as const) {
        if (button && popover?.matches(":popover-open"))
          positionPopover(button, popover);
      }
    };
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, []);

  useEffect(() => {
    if (!available && speedRef.current?.matches(":popover-open"))
      speedRef.current.hidePopover();
  }, [available]);

  const detectedFrom = {
    name: "the track name",
    program: "the MIDI instrument",
    tuning: "the string tuning",
    default: "no instrument information (default)",
  }[detected.source];

  return (
    <>
      <div className="grid order grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-5 px-7 py-4 max-md:grid-cols-1 max-md:px-4">
        <div className="flex min-w-0 items-center gap-4 order-1 md:order-none">
          <div className="grid size-11 shrink-0 place-items-center rounded-md border border-[#41523a] bg-[linear-gradient(140deg,#344d2b,#1d2b21)] text-[#c5dfa9]">
            <Icon name="music" size={25} />
          </div>
          <div>
            <div className="flex items-center gap-3">
              <h2 className="m-0 wrap-anywhere font-display text-lg font-semibold tracking-tight">
                {title}
              </h2>
              <span className="rounded-sm border border-[#405038] px-1 py-1 text-[7px] font-semibold tracking-wider text-[#b0c39b]">
                {source === "Original demo study" ? "DEMO" : "IMPORTED"}
              </span>
            </div>
            <p className="mt-2 text-[10px] text-muted">
              {artist}
              <span className="px-2.5 text-[#48594c]">/</span>
              {tempo} BPM
            </p>
          </div>
        </div>
        <div className="flex items-center justify-center gap-4 order-3 md:order-none">
          <button
            className="inline-flex items-center justify-center rounded p-1.5 text-[#98ae90]"
            aria-label="Restart"
            title="Restart"
            disabled={!available}
            onClick={restart}
          >
            <Icon name="reset" />
          </button>
          <button
            className={`grid size-[45px] place-items-center rounded-full border shadow-[0_0_20px_#c0efa50c] ${
              loading || !ready
                ? "relative border-[#5f7d48] bg-[#2b3c23] text-accent disabled:opacity-100 after:absolute after:-inset-[5px] after:animate-score-spin after:rounded-full after:border-2 after:border-transparent after:border-t-accent after:border-r-[#c0efa566] motion-reduce:after:[animation-duration:3s]"
                : "border-[#d5f7b7] bg-accent text-[#1d3019]"
            }`}
            aria-label={playing ? "Pause" : "Play"}
            disabled={!available}
            onClick={togglePlayback}
          >
            <Icon name={playing ? "pause" : "play"} size={22} />
          </button>
        </div>
        <div className="flex min-w-0 items-end justify-end gap-3 order-2 md:order-none max-md:w-full max-sm:grid max-sm:grid-cols-[auto_minmax(0,1fr)]">
          <div className="shrink-0 text-[8px] tracking-wider text-[#93a58e]">
            <span>SPEED</span>
            <button
              ref={speedButtonRef}
              type="button"
              className="mt-1 block rounded-md border border-[#354430] bg-[#19251d] px-3 py-2 text-[11px] text-[#d3ddcc]"
              aria-label="Playback speed"
              aria-haspopup="dialog"
              popoverTarget={speedId}
              disabled={!available}
            >
              {Math.round(speed * 100)}%
            </button>
            <div
              id={speedId}
              ref={speedRef}
              popover="auto"
              role="dialog"
              aria-label="Playback speed"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  speedRef.current?.hidePopover();
                  speedButtonRef.current?.focus();
                }
              }}
              onToggle={() => {
                if (
                  speedButtonRef.current &&
                  speedRef.current?.matches(":popover-open")
                )
                  positionPopover(speedButtonRef.current, speedRef.current);
              }}
              className="fixed inset-auto m-0 w-56 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-[#405038] bg-[#121d18] p-4 text-[#d3ddcc] shadow-xl"
            >
              <label className="block text-[10px] tracking-wide">
                <span className="flex justify-between">
                  <span>Playback speed</span>
                  <span>{Math.round(speed * 100)}%</span>
                </span>
                <input
                  type="range"
                  min="25"
                  max="150"
                  step="5"
                  value={Math.round(speed * 100)}
                  aria-label="Playback speed"
                  aria-valuetext={`${Math.round(speed * 100)}%`}
                  className="mt-3 w-full accent-[#a8ca8c]"
                  onChange={(event) =>
                    setSpeed(Number(event.target.value) / 100)
                  }
                />
              </label>
              <div className="mt-1 flex justify-between text-[9px] text-[#8c9c90]">
                <span>25%</span>
                <span>150%</span>
              </div>
            </div>
          </div>
          <PlayerTrackSelector
            tracks={tracks}
            selectedTrack={selectedTrack}
            loading={loading}
            selectTrack={selectTrack}
          />
          <div
            className="inline-flex shrink-0 rounded-md border border-[#2e3b30] bg-[#0e1712] p-0.5 max-sm:justify-self-start"
            role="group"
            aria-label="Fretboard view"
          >
            <button
              type="button"
              aria-label="Fretboard (2D)"
              aria-pressed={view === "2d"}
              title="Fretboard"
              className={`rounded px-3 py-1.5 text-xs ${view === "2d" ? "bg-[#293a25] text-[#d9e9c9] shadow-sm" : "text-[#8c9c90]"}`}
              onClick={() => setView("2d")}
            >
              2D
            </button>
            <button
              type="button"
              aria-label="Player POV (3D)"
              aria-pressed={view === "3d"}
              title="Player POV"
              className={`rounded px-3 py-1.5 text-xs ${view === "3d" ? "bg-[#293a25] text-[#d9e9c9] shadow-sm" : "text-[#8c9c90]"}`}
              onClick={() => setView("3d")}
            >
              3D
            </button>
          </div>
          <button
            ref={settingsButtonRef}
            type="button"
            className="grid size-8.5 shrink-0 place-items-center rounded-md border border-[#354430] bg-[#19251d] text-[#c5dfa9] max-sm:justify-self-end"
            aria-label="Player settings"
            aria-haspopup="dialog"
            title="Player settings"
            popoverTarget={settingsId}
          >
            <Icon name="settings" size={20} />
          </button>
        </div>
      </div>

      <div
        id={settingsId}
        ref={settingsRef}
        popover="auto"
        role="dialog"
        aria-labelledby={`${settingsId}-title`}
        onToggle={() => {
          if (
            settingsButtonRef.current &&
            settingsRef.current?.matches(":popover-open")
          )
            positionPopover(settingsButtonRef.current, settingsRef.current);
        }}
        className="fixed inset-auto right-0 top-4 m-0 max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-[#405038] bg-[#121d18] p-0 text-[#e8eee8] shadow-[0_0_1rem_rgba(0,0,0,1)]"
      >
        <div className="flex items-center justify-between gap-4 border-b border-[#2e3b30] px-6 py-4">
          <h2
            id={`${settingsId}-title`}
            className="font-display text-lg font-semibold"
          >
            Player settings
          </h2>
          <button
            type="button"
            className="rounded-md border border-[#354430] px-3 py-2 text-xs text-[#d3ddcc]"
            popoverTarget={settingsId}
            popoverTargetAction="hide"
          >
            Close
          </button>
        </div>
        <div className="space-y-6 p-6 max-md:p-4">
          <div className="w-full text-[10px] tracking-wide text-[#8c9c8c] max-md:text-[9px]">
            {instrumentLabel} <span className="px-2.5 text-[#48594c]">/</span>{" "}
            {tuning.length} strings{" "}
            <span className="px-2.5 text-[#48594c]">/</span>{" "}
            {[...tuning]
              .reverse()
              .map((pitch) => noteName(pitch))
              .join(" ")}
            {capo > 0 ? ` / Capo ${capo}` : ""}
          </div>

          <div className="flex flex-wrap gap-3 max-md:flex-col">
            {staves.length > 1 && (
              <label className="text-[8px] tracking-wider text-[#93a58e] max-md:flex-1">
                STAFF
                <select
                  className="mt-1 block min-w-36 max-w-60 rounded-md border border-[#354430] bg-[#19251d] px-3 py-2 text-[11px] text-[#d3ddcc] max-md:w-full max-md:min-w-0 max-md:max-w-none"
                  aria-label="Instrument staff"
                  value={selectedStaff}
                  onChange={(event) => {
                    const staff = staves.find(
                      (item) => item.index === Number(event.target.value),
                    );
                    if (staff) activateStaff(staff);
                  }}
                >
                  {staves.map((staff) => (
                    <option key={staff.index} value={staff.index}>
                      Staff {staff.index + 1}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <PlayerBodySelector
              choice={instrumentChoice}
              detected={detected.kind}
              title={`Detected ${INSTRUMENT_SPECS[detected.kind].label.toLowerCase()} from ${detectedFrom}`}
              disabled={!tracks.length || loading}
              onChange={(choice) => {
                if (staffRef.current) activateStaff(staffRef.current, choice);
              }}
            />

            <label className="text-[8px] tracking-wider text-[#93a58e] max-md:flex-1">
              SOUND
              <div className="mt-1 block">
                <div
                  className="inline-flex rounded-md border border-[#2e3b30] bg-[#0e1712] p-0.5"
                  role="group"
                  aria-label="Playback sound"
                >
                  <button
                    aria-label="Virtual sounds"
                    aria-pressed={outputMode === "virtual"}
                    className={`flex items-center gap-2 rounded px-3 py-1.5 text-xs ${outputMode === "virtual" ? "bg-[#293a25] text-[#d9e9c9] shadow-sm" : "text-[#8c9c90]"}`}
                    onClick={() => setPlaybackMode("virtual")}
                    disabled={!midiReady || (loading && outputMode === "virtual")}
                  >
                    Virtual sounds
                  </button>
                  <button
                    aria-pressed={outputMode === "midi"}
                    className={`flex items-center gap-2 rounded px-3 py-1.5 text-xs ${outputMode === "midi" ? "bg-[#293a25] text-[#d9e9c9] shadow-sm" : "text-[#8c9c90]"}`}
                    onClick={() => setPlaybackMode("midi")}
                    disabled={!midiReady}
                  >
                    MIDI
                  </button>
                </div>
              </div>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div
              className="inline-flex rounded-md border border-[#2e3b30] bg-[#0e1712] p-0.5 max-md:w-full"
              role="group"
              aria-label="Notes on the fretboard"
            >
              <button
                aria-pressed={!showUpcomingNotes}
                className={`flex items-center gap-2 rounded px-3 py-1.5 text-xs max-md:flex-1 max-md:justify-center ${!showUpcomingNotes ? "bg-[#293a25] text-[#d9e9c9] shadow-sm" : "text-[#8c9c90]"}`}
                onClick={() => setShowUpcomingNotes(false)}
              >
                Current notes
              </button>
              <button
                aria-pressed={showUpcomingNotes}
                className={`flex items-center gap-2 rounded px-3 py-1.5 text-xs max-md:flex-1 max-md:justify-center ${showUpcomingNotes ? "bg-[#293a25] text-[#d9e9c9] shadow-sm" : "text-[#8c9c90]"}`}
                onClick={() => setShowUpcomingNotes(true)}
              >
                Note + next notes
              </button>
            </div>
            <div
              className="inline-flex rounded-md border border-[#2e3b30] bg-[#0e1712] p-0.5 max-md:w-full"
              role="group"
              aria-label="Note labels"
            >
              <button
                aria-pressed={labels === "frets"}
                className={`flex items-center gap-2 rounded px-3 py-1.5 text-xs max-md:flex-1 max-md:justify-center ${labels === "frets" ? "bg-[#293a25] text-[#d9e9c9] shadow-sm" : "text-[#8c9c90]"}`}
                onClick={() => setLabels("frets")}
              >
                Fret numbers
              </button>
              <button
                aria-pressed={labels === "notes"}
                className={`flex items-center gap-2 rounded px-3 py-1.5 text-xs max-md:flex-1 max-md:justify-center ${labels === "notes" ? "bg-[#293a25] text-[#d9e9c9] shadow-sm" : "text-[#8c9c90]"}`}
                onClick={() => setLabels("notes")}
              >
                Note names
              </button>
            </div>
          </div>

          <div className="w-full" role="group" aria-label="Track mixer">
            <label className="mb-3 flex items-center gap-2 text-[10px] text-[#c3d6ba]">
              <span className="min-w-0 flex-1">Master volume</span>
              <input
                type="range"
                min="0"
                max="100"
                value={masterVolume}
                aria-label="Master volume"
                aria-valuetext={`${masterVolume}%`}
                className="w-24 accent-[#a8ca8c] max-sm:w-16"
                onChange={(event) =>
                  setMasterVolume(Number(event.target.value))
                }
              />
              <span className="w-8 shrink-0 text-right tabular-nums">
                {masterVolume}%
              </span>
            </label>
            <span className="text-[8px] tracking-[1.3px] text-[#93a58e]">
              TRACKS
            </span>
            {outputMode === "midi" && (
              <span className="ml-2 text-[10px] text-[#93a58e]">
                Pan controls are available in Virtual sounds.
              </span>
            )}
            <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto rounded-md border border-[#2e3b30] bg-[#0e1712] p-2">
              {allTracks.map((item) => {
                const name = item.name || `Track ${item.index + 1}`;
                return (
                  <div
                    className="flex min-w-0 flex-wrap items-center gap-2 rounded-md bg-[#19251d] px-2 py-1 text-[10px] text-[#c3d6ba]"
                    key={item.index}
                  >
                    <span className="min-w-0 flex-1 truncate" title={name}>
                      {name}
                    </span>
                    <button
                      className={`inline-flex items-center justify-center rounded p-1.5 text-[#98ae90] ${muted.has(item.index) ? "bg-[#2b3c23] text-accent" : ""}`}
                      aria-label={`Mute ${name}`}
                      aria-pressed={muted.has(item.index)}
                      title={
                        muted.has(item.index)
                          ? `Unmute ${name}`
                          : `Mute ${name}`
                      }
                      disabled={!available}
                      onClick={() => toggleTrack(item.index, "mute")}
                    >
                      <Icon
                        name={muted.has(item.index) ? "mute" : "sound"}
                        size={17}
                      />
                    </button>
                    <button
                      className={`inline-flex items-center justify-center rounded p-1.5 text-[#98ae90] ${solo.has(item.index) ? "bg-[#2b3c23] text-accent" : ""}`}
                      aria-label={`Solo ${name}`}
                      aria-pressed={solo.has(item.index)}
                      title={
                        solo.has(item.index)
                          ? `Stop soloing ${name}`
                          : `Solo ${name}`
                      }
                      disabled={!available}
                      onClick={() => toggleTrack(item.index, "solo")}
                    >
                      <Icon name="headphones" size={17} />
                    </button>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={volumes[item.index] ?? 100}
                      aria-label={`Volume ${name}`}
                      aria-valuetext={`${volumes[item.index] ?? 100}%`}
                      className="w-24 min-w-0 accent-[#a8ca8c] max-sm:w-16"
                      disabled={!midiReady}
                      onChange={(event) =>
                        setTrackVolume(item.index, Number(event.target.value))
                      }
                    />
                    <span className="w-8 shrink-0 text-right tabular-nums">
                      {volumes[item.index] ?? 100}%
                    </span>
                    {outputMode === "virtual" && (
                      <PanKnob
                        name={name}
                        pan={pans[item.index] ?? 0}
                        setPan={(pan) => setTrackPan(item.index, pan)}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
