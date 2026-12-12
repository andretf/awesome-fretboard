import type { synth } from "@coderline/alphatab";
import { createAudioPlayback } from "./audio-playback.ts";

export type Mix = {
  muted: ReadonlySet<number>;
  solo: ReadonlySet<number>;
  volumes: Readonly<Record<number, number>>;
};

export function stemGain(index: number, mix: Mix) {
  return mix.muted.has(index) || (mix.solo.size && !mix.solo.has(index))
    ? 0
    : (mix.volumes[index] ?? 100) / 100;
}

// The CBR LAME stream has no gapless tag: decoder + encoder priming at 22.05 kHz.
const MP3_PRIMING_SECONDS = (576 + 529) / 22_050;

type Stem = {
  media: HTMLAudioElement;
  url: string;
  gain?: GainNode;
  source?: MediaElementAudioSourceNode;
};

export function createStemMixer(
  update: (time: number) => void,
  onError: (error: unknown) => void,
  onEnd: () => void,
) {
  const stems = new Map<number, Stem>();
  const playback = createAudioPlayback();
  let context: AudioContext | undefined;
  let master: GainNode | undefined;
  let level = 1;
  let rate = 1;
  let position = 0;
  let raf = 0;
  let playing = false;
  let generation = 0;
  let gains = new Map<number, number>();
  const leader = () => stems.values().next().value?.media;
  const seekMedia = (media: HTMLAudioElement, seconds: number) => {
    if (!Number.isFinite(media.duration)) return;
    media.currentTime = Math.max(
      0,
      Math.min(media.duration, seconds + MP3_PRIMING_SECONDS),
    );
  };
  const tick = () => {
    const clock = leader();
    if (!playing || !clock) return;
    position = Math.max(0, clock.currentTime - MP3_PRIMING_SECONDS) * 1000;
    for (const { media } of stems.values()) {
      if (
        media !== clock &&
        Math.abs(media.currentTime - clock.currentTime) > 0.04
      )
        seekMedia(media, position / 1000);
    }
    update(position / rate);
    if (playing) raf = requestAnimationFrame(tick);
  };
  const pause = () => {
    generation++;
    playing = false;
    cancelAnimationFrame(raf);
    for (const { media } of stems.values()) playback.pause(media);
  };
  const clear = () => {
    pause();
    for (const { media, url, gain, source } of stems.values()) {
      media.onended = null;
      media.removeAttribute("src");
      media.load();
      source?.disconnect();
      gain?.disconnect();
      URL.revokeObjectURL(url);
    }
    stems.clear();
  };
  const handler: synth.IExternalMediaHandler = {
    get backingTrackDuration() {
      return (
        Math.max(0, (leader()?.duration ?? 0) - MP3_PRIMING_SECONDS) * 1000
      );
    },
    get playbackRate() {
      return rate;
    },
    set playbackRate(value) {
      rate = value;
      for (const { media } of stems.values()) media.playbackRate = value;
    },
    get masterVolume() {
      return level;
    },
    set masterVolume(value) {
      level = value;
      if (master) master.gain.value = value;
    },
    seekTo(ms) {
      position = ms * rate;
      for (const { media } of stems.values()) seekMedia(media, position / 1000);
    },
    play() {
      if (!leader()) {
        queueMicrotask(() => onError(new Error("No score audio is ready.")));
        return;
      }
      const version = ++generation;
      try {
        if (!context) {
          context = new AudioContext();
          master = context.createGain();
          master.gain.value = level;
          master.connect(context.destination);
        }
        for (const [index, stem] of stems) {
          if (stem.source) continue;
          stem.source = context.createMediaElementSource(stem.media);
          stem.gain = context.createGain();
          stem.gain.gain.value = gains.get(index) ?? 1;
          stem.source.connect(stem.gain).connect(master!);
        }
        const resume = context.resume();
        const starts = [...stems.values()].map(({ media }) => {
          seekMedia(media, position / 1000);
          return playback.play(media);
        });
        playing = true;
        void Promise.all([resume, ...starts])
          .then(() => {
            if (version === generation) raf = requestAnimationFrame(tick);
          })
          .catch((error: unknown) => {
            if (version !== generation) return;
            pause();
            onError(error);
          });
      } catch (error) {
        pause();
        queueMicrotask(() => onError(error));
      }
    },
    pause,
  };
  return {
    handler,
    setMix(mix: Mix) {
      gains = new Map(
        [...stems.keys()].map((index) => [index, stemGain(index, mix)]),
      );
      for (const [index, { gain }] of stems)
        if (gain) gain.gain.value = gains.get(index) ?? 1;
    },
    async load(blobs: Map<number, Blob>, signal: AbortSignal) {
      clear();
      signal.throwIfAborted();
      const loaded = [...blobs]
        .sort(([a], [b]) => a - b)
        .map(([index, blob]) => {
          const media = new Audio();
          media.preload = "auto";
          media.preservesPitch = true;
          const url = URL.createObjectURL(blob);
          stems.set(index, { media, url });
          return new Promise<void>((resolve, reject) => {
            const cleanup = () => {
              media.removeEventListener("canplay", ready);
              media.removeEventListener("error", error);
              signal.removeEventListener("abort", abort);
            };
            const ready = () => {
              cleanup();
              resolve();
            };
            const error = () => {
              cleanup();
              reject(new Error(`Browser could not decode track ${index}.`));
            };
            const abort = () => {
              cleanup();
              reject(signal.reason);
            };
            media.addEventListener("canplay", ready, { once: true });
            media.addEventListener("error", error, { once: true });
            signal.addEventListener("abort", abort, { once: true });
            media.src = url;
            media.playbackRate = rate;
          });
        });
      await Promise.all(loaded);
      handler.seekTo(position / rate);
      if (stems.size)
        leader()!.onended = () => {
          if (playing) onEnd();
        };
    },
    clear,
    dispose() {
      clear();
      if (context) void context.close().catch(onError);
    },
  };
}
