"use client";

import { useSyncExternalStore } from "react";
import type { PracticeTimeline } from "@/lib/alpha";
import { formatTime } from "@/lib/fretboard";
import type { Playhead } from "./use-playhead";

export type PlayerPosition = {
  time: number;
  total: number;
  tick: number;
  tempo: number;
};

export function PlayerTimeline({
  timeline,
  playhead,
  speed,
  available,
  ready,
  seek,
  seekTime,
}: {
  timeline: PracticeTimeline;
  playhead: Playhead;
  speed: number;
  available: boolean;
  ready: boolean;
  seek: (tick: number) => void;
  seekTime: (milliseconds: number) => void;
}) {
  const position = useSyncExternalStore(
    playhead.subscribe,
    playhead.position,
    playhead.initialPosition,
  );
  const timelineDuration = timeline.duration;
  const timelineTime = Math.min(position.time * speed, timelineDuration);
  const rulerStep =
    [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600].find(
      (seconds) => timelineDuration / speed / 1000 / seconds <= 8,
    ) ?? Math.ceil(timelineDuration / speed / 8000);
  const rulerMarks = Array.from(
    { length: Math.ceil(timelineDuration / speed / 1000 / rulerStep) },
    (_, index) => index * rulerStep * 1000,
  );

  return (
    <div className="border-b border-border px-7 pb-6 max-md:px-4">
      <div className="timeline">
        <span>{formatTime(position.time)}</span>
        <div className="timeline-track">
          <div
            className="bar-shortcuts"
            role="group"
            aria-label="Bars with notes"
          >
            {timeline.bars.map((bar, index, shortcuts) => {
              const gap = Math.min(
                bar.time - (shortcuts[index - 1]?.time ?? -timelineDuration),
                (shortcuts[index + 1]?.time ?? timelineDuration) - bar.time,
              );
              const label = `Jump to bar ${bar.barIndex + 1} at ${formatTime(bar.time / speed)}`;
              return (
                <button
                  key={bar.startTick}
                  disabled={!available}
                  aria-current={
                    position.tick >= bar.startTick &&
                    position.tick < bar.endTick
                      ? "location"
                      : undefined
                  }
                  aria-label={label}
                  title={label}
                  style={{
                    left: `${(bar.time / timelineDuration) * 100}%`,
                    maxWidth: `${(gap / timelineDuration) * 100}%`,
                  }}
                  onClick={() => seek(bar.startTick)}
                />
              );
            })}
            {ready && !timeline.bars.length && (
              <span className="timeline-empty">No notes on this staff.</span>
            )}
          </div>
          <div className="timeline-scrubber">
            <div className="timeline-activity" aria-hidden="true">
              {timeline.activity.map((range) => (
                <span
                  key={range.start}
                  style={{
                    left: `${(range.start / timelineDuration) * 100}%`,
                    width: `${((range.end - range.start) / timelineDuration) * 100}%`,
                  }}
                />
              ))}
              <div
                className="timeline-progress"
                style={{
                  width: `${timelineDuration ? (timelineTime / timelineDuration) * 100 : 0}%`,
                }}
              />
            </div>
            <input
              aria-label="Playback position"
              aria-valuetext={`${formatTime(position.time)} of ${formatTime(position.total)}`}
              type="range"
              min="0"
              max={Math.max(1, timelineDuration)}
              step="1"
              value={timelineTime}
              onChange={(event) => seekTime(Number(event.target.value) / speed)}
              disabled={!available || !timelineDuration}
            />
          </div>
          <div className="timeline-ruler" aria-hidden="true">
            {rulerMarks.map((time) => (
              <span
                key={time}
                style={{
                  left: `${((time * speed) / timelineDuration) * 100}%`,
                }}
              >
                {formatTime(time)}
              </span>
            ))}
          </div>
        </div>
        <span>{formatTime(position.total)}</span>
      </div>
    </div>
  );
}
