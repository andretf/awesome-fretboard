import { useCallback, useRef, useState } from "react";
import type { synth } from "@coderline/alphatab";
import type { Api } from "@/lib/alpha";
import { getStemSources, type ScoreSource } from "@/lib/score-audio";
import { createStemMixer, type Mix } from "@/lib/stem-mixer";

type AudioState =
  | { status: "idle" | "ready" | "error" }
  | { status: "loading"; loaded: number; total: number };

const AUDIO_IDLE_TIMEOUT_MS = 60_000;

export function useScoreAudio(setError: (message: string) => void) {
  const mixer = useRef<ReturnType<typeof createStemMixer> | null>(null);
  const player = useRef<Api | null>(null);
  const request = useRef<AbortController | null>(null);
  const mix = useRef<Mix>({ muted: new Set(), solo: new Set(), volumes: {} });
  const stateRef = useRef<AudioState>({ status: "idle" });
  const [state, setState] = useState<AudioState>({ status: "idle" });

  const report = useCallback((next: AudioState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const connect = useCallback(
    (api: Api) => {
      const output = api.player?.output;
      if (!output || !("updatePosition" in output) || !("handler" in output))
        throw new Error("alphaTab external media output is unavailable.");
      player.current = api;
      const external = output as synth.IExternalMediaSynthOutput;
      mixer.current ??= createStemMixer(
        (time) => {
          const current = api.player?.output;
          if (
            current &&
            "updatePosition" in current &&
            typeof current.updatePosition === "function"
          )
            current.updatePosition(time);
        },
        (error) => {
          console.error("Virtual playback failed", error);
          api.pause();
          setError(
            "We couldn't play the audio. Try again or switch to MIDI in player settings.",
          );
        },
        () => api.stop(),
      );
      external.handler = mixer.current.handler;
      external.handler.playbackRate = api.playbackSpeed;
      external.handler.masterVolume = api.masterVolume;
    },
    [setError],
  );

  const clear = useCallback(() => {
    request.current?.abort();
    request.current = null;
    mixer.current?.clear();
    report({ status: "idle" });
  }, [report]);

  const cancelLoading = useCallback(() => {
    if (stateRef.current.status === "loading") clear();
  }, [clear]);

  const prepare = useCallback(
    async (source: ScoreSource) => {
      if (
        stateRef.current.status === "ready" ||
        stateRef.current.status === "loading"
      )
        return;
      const renderer = mixer.current;
      if (!renderer)
        throw new Error("Cannot prepare audio before connecting the player.");
      const controller = new AbortController();
      request.current = controller;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let timedOut = false;
      const onActivity = () => {
        if (controller.signal.aborted) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort(
            new DOMException("Audio stopped loading.", "TimeoutError"),
          );
        }, AUDIO_IDLE_TIMEOUT_MS);
      };
      const onProgress = (loaded: number, total: number) => {
        if (controller.signal.aborted) return;
        onActivity();
        report({ status: "loading", loaded, total });
      };
      onActivity();
      report({ status: "loading", loaded: 0, total: 0 });
      try {
        const sources = await getStemSources(
          source,
          controller.signal,
          onProgress,
        );
        controller.signal.throwIfAborted();
        await renderer.load(
          sources,
          controller.signal,
          onProgress,
          onActivity,
          () => {
            renderer.setMix(mix.current);
            report({ status: "ready" });
          },
        );
      } catch (error) {
        if (
          request.current !== controller ||
          (controller.signal.aborted && !timedOut)
        )
          return;
        controller.abort();
        const output = player.current?.player?.output;
        if (
          output &&
          "handler" in output &&
          output.handler === renderer.handler
        )
          player.current?.pause();
        renderer.clear();
        console.error("Preparing virtual audio failed", error);
        setError(
          timedOut
            ? "Audio preparation timed out. Retry Virtual sounds or switch to MIDI in player settings."
            : "We couldn't prepare the audio. Retry Virtual sounds or switch to MIDI in player settings.",
        );
        report({ status: "error" });
      } finally {
        clearTimeout(timer);
        if (request.current === controller) request.current = null;
      }
    },
    [report, setError],
  );

  const applyMix = useCallback((next: Mix) => {
    mix.current = next;
    mixer.current?.setMix(next);
  }, []);

  const setPlaybackSpeed = useCallback((api: Api, speed: number) => {
    if (mixer.current) mixer.current.handler.playbackRate = speed;
    api.playbackSpeed = speed;
  }, []);

  const dispose = useCallback(() => {
    request.current?.abort();
    request.current = null;
    mixer.current?.dispose();
    mixer.current = null;
    player.current = null;
    stateRef.current = { status: "idle" };
  }, []);

  return {
    state,
    connect,
    clear,
    prepare,
    applyMix,
    setPlaybackSpeed,
    cancelLoading,
    dispose,
  };
}
