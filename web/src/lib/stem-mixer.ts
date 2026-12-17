import type { synth } from "@coderline/alphatab";
import { createAudioPlayback } from "./audio-playback.ts";
import { streamStems, type getStemSources } from "./score-audio.ts";

export type Mix = {
  muted: ReadonlySet<number>;
  solo: ReadonlySet<number>;
  volumes: Readonly<Record<number, number>>;
  pans: Readonly<Record<number, number>>;
};

export function initialMix(): Mix {
  return { muted: new Set(), solo: new Set(), volumes: {}, pans: {} };
}

export function scorePan(balance: number) {
  return Math.round((Math.max(0, Math.min(16, balance)) - 8) * 12.5);
}

export function stemGain(index: number, mix: Omit<Mix, "pans">) {
  return mix.muted.has(index) || (mix.solo.size && !mix.solo.has(index))
    ? 0
    : (mix.volumes[index] ?? 100) / 100;
}

// The CBR LAME stream has no gapless tag: decoder + encoder priming at 22.05 kHz.
const MP3_PRIMING_SECONDS = (576 + 529) / 22_050;
const MP3_TYPE = "audio/mpeg";

function waitForMediaEvent(
  target: EventTarget,
  event: "sourceopen" | "updateend",
  signal: AbortSignal,
  start?: () => void,
) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const listeners = new AbortController();
    const options = { once: true, signal: listeners.signal };
    const fail = (error: unknown) => {
      listeners.abort();
      reject(error);
    };
    target.addEventListener(
      event,
      () => {
        listeners.abort();
        resolve();
      },
      options,
    );
    target.addEventListener(
      "error",
      () => fail(new Error("MP3 buffering failed.")),
      options,
    );
    signal.addEventListener("abort", () => fail(signal.reason), options);
    try {
      start?.();
    } catch (error) {
      fail(error);
    }
  });
}

type Stem = {
  media: HTMLAudioElement;
  durationMs: number;
  objectUrl?: string;
  gain?: GainNode;
  panner?: StereoPannerNode;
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
  let mix = initialMix();
  const leader = () =>
    [...stems.values()].reduce<Stem | undefined>(
      (longest, stem) =>
        !longest || stem.durationMs > longest.durationMs ? stem : longest,
      undefined,
    )?.media;
  const seekMedia = (media: HTMLAudioElement, seconds: number) => {
    const target = Math.max(0, seconds + MP3_PRIMING_SECONDS);
    if (Number.isFinite(media.duration))
      media.currentTime = Math.min(media.duration, target);
    else if (
      media.buffered.length &&
      target >= media.buffered.start(0) &&
      target <= media.buffered.end(0)
    )
      media.currentTime = target;
  };
  const tick = () => {
    const clock = leader();
    if (!playing || !clock) return;
    position = Math.max(0, clock.currentTime - MP3_PRIMING_SECONDS) * 1000;
    for (const { media } of stems.values()) {
      if (
        media !== clock &&
        !media.seeking &&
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
    for (const { media, gain, panner, source, objectUrl } of stems.values()) {
      media.onended = null;
      media.onerror = null;
      media.onprogress = null;
      media.removeAttribute("src");
      media.load();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      source?.disconnect();
      gain?.disconnect();
      panner?.disconnect();
    }
    stems.clear();
  };
  const handler: synth.IExternalMediaHandler = {
    get backingTrackDuration() {
      const media = leader();
      const duration = media?.duration;
      const fallback = Number(media?.dataset.durationMs ?? 0) / 1000;
      return Math.max(
        0,
        ((typeof duration === "number" && Number.isFinite(duration)
          ? duration
          : fallback) -
          MP3_PRIMING_SECONDS) *
          1000,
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
          stem.panner = context.createStereoPanner();
          stem.gain.gain.value = stemGain(index, mix);
          stem.panner.pan.value = (mix.pans[index] ?? 0) / 100;
          stem.source.connect(stem.gain).connect(stem.panner).connect(master!);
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
    setMix(next: Mix) {
      mix = next;
      for (const [index, { gain, panner }] of stems) {
        if (gain) gain.gain.value = stemGain(index, mix);
        if (panner) panner.pan.value = (mix.pans[index] ?? 0) / 100;
      }
    },
    async load(
      { tracks, batchUrl }: Awaited<ReturnType<typeof getStemSources>>,
      signal: AbortSignal,
      onLoaded: (loaded: number, total: number) => void,
      onActivity: () => void,
      onReady: () => void,
    ) {
      clear();
      signal.throwIfAborted();
      // Larger scores share one connection instead of exhausting HTTP/1.1's
      // per-origin connection pool with one request per track.
      const useBatch = tracks.size > 6;
      const progressive =
        useBatch && globalThis.MediaSource?.isTypeSupported(MP3_TYPE);
      let receiving = useBatch;
      const inputs = new Map<
        number,
        { source: MediaSource; buffer: Promise<SourceBuffer> }
      >();
      const downloads = new Map<number, BlobPart[]>();
      for (const index of tracks.keys()) {
        if (progressive) {
          const source = new MediaSource();
          const buffer = waitForMediaEvent(source, "sourceopen", signal).then(
            () => source.addSourceBuffer(MP3_TYPE),
          );
          inputs.set(index, { source, buffer });
        } else if (useBatch) downloads.set(index, []);
      }

      const transfer = useBatch
        ? streamStems(
            batchUrl,
            tracks.keys(),
            signal,
            onActivity,
            async (index, bytes) => {
              const input = inputs.get(index);
              if (!input) {
                if (bytes.length) downloads.get(index)!.push(bytes);
              } else if (bytes.length) {
                const buffer = await input.buffer;
                await waitForMediaEvent(buffer, "updateend", signal, () =>
                  buffer.appendBuffer(bytes),
                );
              } else {
                input.source.endOfStream();
              }
            },
          ).finally(() => {
            receiving = false;
          })
        : undefined;

      let loadedCount = 0;
      let prepared = false;
      let rejectMedia!: (error: Error) => void;
      const mediaFailure = new Promise<never>((_, reject) => {
        rejectMedia = reject;
      });
      const loaded = [...tracks]
        .sort(([a], [b]) => a - b)
        .map(async ([index, { url, durationMs }]) => {
          const parts = downloads.get(index);
          if (parts) await transfer;
          signal.throwIfAborted();
          const input = inputs.get(index);
          const objectUrl = input
            ? URL.createObjectURL(input.source)
            : parts && URL.createObjectURL(new Blob(parts, { type: MP3_TYPE }));
          const media = new Audio();
          media.preload = "auto";
          media.preservesPitch = true;
          media.dataset.durationMs = String(durationMs);
          stems.set(index, { media, durationMs, objectUrl });
          media.onerror = () => {
            const error = new Error(
              `Browser could not load track ${index}: ${media.error?.message ?? "Unknown media error"}`,
            );
            if (prepared && !receiving) onError(error);
            else rejectMedia(error);
          };
          media.onprogress = onActivity;
          const canPlay = new Promise<void>((resolve, reject) => {
            const cleanup = () => {
              media.removeEventListener("canplay", ready);
              signal.removeEventListener("abort", abort);
            };
            const ready = () => {
              cleanup();
              onLoaded(++loadedCount, tracks.size);
              resolve();
            };
            const abort = () => {
              cleanup();
              reject(signal.reason);
            };
            media.addEventListener("canplay", ready, { once: true });
            signal.addEventListener("abort", abort, { once: true });
            media.crossOrigin = "anonymous";
            media.src = objectUrl ?? url;
            media.playbackRate = rate;
          });
          await Promise.all([canPlay, input?.buffer]);
        });
      const ready = Promise.all(loaded).then(() => {
        signal.throwIfAborted();
        const clock = leader();
        if (!clock) throw new Error("No score audio is ready.");
        prepared = true;
        handler.seekTo(position / rate);
        clock.onended = () => {
          if (playing) onEnd();
        };
        onReady();
      });
      await Promise.race([Promise.all([ready, transfer]), mediaFailure]);
    },
    clear,
    dispose() {
      clear();
      if (context) void context.close().catch(onError);
    },
  };
}
