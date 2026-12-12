type AudioOutput = Pick<HTMLAudioElement, "play" | "pause">;

export function createAudioPlayback() {
  let pauseVersion = 0;

  return {
    async play(audio: AudioOutput): Promise<void> {
      const version = pauseVersion;
      try {
        await audio.play();
      } catch (cause) {
        if (
          version !== pauseVersion &&
          cause instanceof DOMException &&
          cause.name === "AbortError"
        ) {
          return;
        }
        throw cause;
      }
    },
    pause(audio: AudioOutput | null): void {
      if (!audio) return;
      pauseVersion++;
      audio.pause();
    },
  };
}
