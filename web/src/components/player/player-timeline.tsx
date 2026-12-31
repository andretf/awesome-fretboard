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

  return (
    <div className="border-b border-border px-7 pb-0 max-md:px-4">
      <div className="flex items-start gap-[15px] font-[monospace] text-[10px]/[normal] text-[#91a38e] [--bar-pin-row:14px] [&>span]:pt-[calc(var(--bar-pin-row))]">
        <span>{formatTime(position.time)}</span>
        <div className="min-w-0 flex-1">
          <div
            className="relative flex h-2 items-center"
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
                  className="absolute bottom-0 grid h-2 w-1 p-0 text-[#8caa7f] outline-offset-0 before:h-(--bar-pin-row) before:w-[min(1px,100%)] before:rounded-xs before:bg-current not-disabled:hover:text-accent focus-visible:text-accent aria-[current=location]:text-accent aria-[current=location]:before:h-2"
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
              <span className="text-muted">No notes on this staff.</span>
            )}
          </div>
          <div className="relative">
            <div
              className="relative h-6 overflow-hidden rounded-sm bg-[#0c1510] inset-shadow-[0_0_0_1px_#2c3b2d]"
              aria-hidden="true"
            >
              {timeline.activity.map((range) => (
                <span
                  key={range.start}
                  className="absolute inset-y-0 border-x border-[#82a66b55] bg-[#4a6940]"
                  style={{
                    left: `${(range.start / timelineDuration) * 100}%`,
                    width: `${((range.end - range.start) / timelineDuration) * 100}%`,
                  }}
                />
              ))}
              <div
                className="absolute bottom-0 left-0 h-[3px] bg-accent"
                style={{
                  width: `${timelineDuration ? (timelineTime / timelineDuration) * 100 : 0}%`,
                }}
              />
            </div>
            <input
              className="timeline-range absolute inset-x-0 top-0 m-0 h-[34px] w-full cursor-pointer appearance-none rounded-sm bg-transparent disabled:cursor-not-allowed"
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
        </div>
        <span>{formatTime(position.total)}</span>
      </div>
    </div>
  );
}
