import assert from "node:assert/strict";
import { test } from "node:test";
import { stemGain } from "./stem-mixer.ts";
import { createAudioPlayback } from "./audio-playback.ts";

test("a deliberate pause can interrupt a pending play, even after resuming", async () => {
  const playback = createAudioPlayback();
  let rejectPlay!: (reason: unknown) => void;
  const audio = {
    play: () =>
      new Promise<void>((_, reject) => {
        rejectPlay = reject;
      }),
    pause: () => {},
  };

  const firstPlay = playback.play(audio);
  playback.pause(audio);
  const secondPlay = playback.play({ ...audio, play: async () => {} });
  rejectPlay(new DOMException("Interrupted by pause", "AbortError"));
  await Promise.all([firstPlay, secondPlay]);
});

test("unexpected playback failures remain visible", async () => {
  const playback = createAudioPlayback();
  const abort = new DOMException("Unexpected interruption", "AbortError");
  await assert.rejects(
    playback.play({
      play: async () => {
        throw abort;
      },
      pause: () => {},
    }),
    abort,
  );

  let rejectPlay!: (reason: unknown) => void;
  const audio = {
    play: () =>
      new Promise<void>((_, reject) => {
        rejectPlay = reject;
      }),
    pause: () => {},
  };
  const pending = playback.play(audio);
  playback.pause(audio);
  const failure = new DOMException("Playback blocked", "NotAllowedError");
  rejectPlay(failure);
  await assert.rejects(pending, failure);
});
test("stem gains preserve individual volumes; mute takes priority over solo", () => {
  const volumes = { 0: 40, 1: 75, 2: 60 };
  const muted = new Set([1]);
  const solo = new Set([0, 1]);
  assert.equal(stemGain(0, { volumes, muted, solo }), 0.4);
  assert.equal(stemGain(1, { volumes, muted, solo }), 0);
  assert.equal(stemGain(2, { volumes, muted, solo }), 0);
  assert.equal(stemGain(2, { volumes, muted, solo: new Set() }), 0.6);
});
