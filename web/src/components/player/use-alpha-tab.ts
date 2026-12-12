import { useEffect, useRef, useState, type RefObject } from "react";
import { DEMO, loadEngine, type AlphaModule, type Api } from "@/lib/alpha";

export function useAlphaTab(
  host: RefObject<HTMLDivElement | null>,
  scroll: RefObject<HTMLDivElement | null>,
  subscribe: (api: Api, alphaTab: AlphaModule, active: () => boolean) => void,
  disposeAudio: () => void,
  setError: (message: string) => void,
  // A soundfont starts the engine with the MIDI synthesizer instead of virtual (external media) sounds.
  initialSoundFont: () => string | null,
) {
  const apiRef = useRef<Api | null>(null);
  const [engineLoaded, setEngineLoaded] = useState(false);
  const [initializing, setInitializing] = useState(true);

  useEffect(() => {
    let disposed = false;
    let api: Api | undefined;
    void loadEngine()
      .then((alphaTab) => {
        if (disposed || !host.current || !scroll.current) return;
        const soundFont = initialSoundFont();
        api = new alphaTab.AlphaTabApi(host.current, {
          core: {
            scriptFile: new URL(
              "/alphatab/alphaTab.min.js",
              window.location.href,
            ).href,
            fontDirectory: "/alphatab/font/",
            useWorkers: true,
          },
          display: { layoutMode: "horizontal", scale: 0.9 },
          player: {
            playerMode: soundFont
              ? alphaTab.PlayerMode.EnabledSynthesizer
              : alphaTab.PlayerMode.EnabledExternalMedia,
            ...(soundFont && { soundFont }),
            scrollMode: "continuous",
            scrollElement: scroll.current,
            enableCursor: true,
            enableElementHighlighting: true,
            enableSeekToClick: true,
            enablePlaybackRangeSelection: false,
          },
        });
        apiRef.current = api;
        subscribe(api, alphaTab, () => !disposed);
        setEngineLoaded(true);
        api.tex(DEMO);
        setInitializing(false);
      })
      .catch((cause: unknown) => {
        if (disposed) return;
        console.error("Player initialization failed", cause);
        setError(
          "We couldn't start the player. Please reload the page and try again.",
        );
        setInitializing(false);
      });
    return () => {
      disposed = true;
      apiRef.current = null;
      api?.destroy();
      disposeAudio();
    };
  }, [host, scroll, subscribe, disposeAudio, setError, initialSoundFont]);

  return { apiRef, engineLoaded, initializing };
}
