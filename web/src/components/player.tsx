"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  buildFingerings,
  buildPracticeTimeline,
  DEMO,
  fretboardAtTick,
  staffInstrument,
  staffTuning,
  type AlphaModule,
  type Api,
  type PracticeTimeline,
  type Staff,
  type Track,
} from "@/lib/alpha";
import { STANDARD_TUNING, type Fingering } from "@/lib/fretboard";
import {
  INSTRUMENT_SPECS,
  type DetectionSource,
  type InstrumentKind,
} from "@/lib/instrument";
import type { PlayerSettings } from "@/lib/player-settings";
import type { ScoreSource } from "@/lib/score-audio";
import { initialMix, scorePan, type Mix } from "@/lib/stem-mixer";
import {
  PlayerHeader,
  PlayerFooter,
  PracticeTip,
  ScoreImporter,
} from "./player/player-layout";
import { PlayerControls } from "./player/player-controls";
import { PlayerFretboard } from "./player/player-fretboard";
import { PlayerTimeline } from "./player/player-timeline";
import { useAlphaTab } from "./player/use-alpha-tab";
import {
  getPlayerSettings,
  updatePlayerSettings,
  usePlayerSettings,
} from "./player/use-player-settings";
import { usePlayhead } from "./player/use-playhead";
import { useScoreAudio } from "./player/use-score-audio";

type OutputMode = PlayerSettings["outputMode"];
const SOUNDFONT = "/alphatab/soundfont/sonivox.sf2";
const demo: ScoreSource = { kind: "alphaTex", text: DEMO };
const noTimeline: PracticeTimeline = { duration: 0, activity: [], bars: [] };
function preferredStaff(tracks: Track[]) {
  const pitched = tracks
    .flatMap((track) => track.staves)
    .filter((staff) => !staff.isPercussion);
  return pitched.find((staff) => staff.isStringed) ?? pitched[0];
}

export default function Player() {
  const host = useRef<HTMLDivElement>(null);
  const scoreScroll = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const engine = useRef<AlphaModule | null>(null);
  const staffRef = useRef<Staff | null>(null);
  const fingerings = useRef(new Map<number, Fingering>());
  const hasActivePosition = useRef(false);
  const awaitingMidiPosition = useRef(false);
  const restoreTick = useRef<number | null>(null);
  const importRequest = useRef(0);
  const scoreSource = useRef<ScoreSource>(demo);
  const output = useRef<OutputMode>("virtual");
  const mixRef = useRef<Mix>(initialMix());
  const [mix, setMix] = useState(initialMix);
  const { outputMode, masterVolume, showUpcomingNotes, labels, speed, view } =
    usePlayerSettings();
  const [engineState, setEngineState] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [pendingFileName, setPendingFileName] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");
  const [source, setSource] = useState("Original demo study");
  const [title, setTitle] = useState("The open road");
  const [artist, setArtist] = useState("Awesome Fretboard sessions");
  const [allTracks, setAllTracks] = useState<Track[]>([]);
  const tracks = useMemo(
    () =>
      allTracks.filter((track) =>
        track.staves.some((staff) => !staff.isPercussion),
      ),
    [allTracks],
  );
  const [selectedTrack, setSelectedTrack] = useState(0);
  const [selectedStaff, setSelectedStaff] = useState(0);
  const [tuning, setTuning] = useState(STANDARD_TUNING);
  const [capo, setCapo] = useState(0);
  const [usedFrets, setUsedFrets] = useState(0);
  const [detected, setDetected] = useState<{
    kind: InstrumentKind;
    source: DetectionSource;
  }>({
    kind: "acoustic",
    source: "default",
  });
  const [instrumentChoice, setInstrumentChoice] = useState<
    InstrumentKind | "auto"
  >("auto");
  const [inferred, setInferred] = useState(false);
  const [fallbackTuning, setFallbackTuning] = useState(false);
  const [unmapped, setUnmapped] = useState(0);
  const [tempo, setTempo] = useState(96);
  const [timeline, setTimeline] = useState(noTimeline);
  const [bars, setBars] = useState(8);
  const [dragging, setDragging] = useState(false);
  const playhead = usePlayhead();
  const {
    state: audio,
    connect,
    clear,
    prepare,
    applyMix: applyStemMix,
    setPlaybackSpeed,
    cancelLoading,
    dispose,
  } = useScoreAudio(setError);

  const frameAt = useCallback((api: Api, tick: number) => {
    if (!api.tickCache || !staffRef.current) return;
    return (
      fretboardAtTick(
        api.tickCache,
        fingerings.current,
        tick,
        hasActivePosition.current,
        staffRef.current.capo,
      ) ?? undefined
    );
  }, []);

  const setStaff = useCallback(
    (api: Api, staff: Staff, choice: InstrumentKind | "auto" = "auto") => {
      const model = engine.current?.model;
      if (!model) throw new Error("The notation engine is unavailable.");
      staffRef.current = staff;
      const detection = staffInstrument(staff, model);
      const tuning = staffTuning(
        staff,
        choice === "auto" ? detection.kind : choice,
      );
      const resolved = buildFingerings(staff, model, tuning);
      fingerings.current = resolved.beats;
      setSelectedTrack(staff.track.index);
      setSelectedStaff(staff.index);
      setDetected(detection);
      setInstrumentChoice(choice);
      setTuning(tuning);
      setFallbackTuning(!staff.tuning.length);
      setCapo(staff.capo);
      setUsedFrets(resolved.maxFret);
      setInferred(resolved.inferred);
      setUnmapped(resolved.unmapped);
      if (api.tickCache)
        setTimeline(buildPracticeTimeline(api.tickCache, staff));
      const frame = frameAt(api, api.tickPosition);
      if (frame) playhead.setFrame(frame);
    },
    [frameAt, playhead],
  );

  const applyMidiMix = useCallback((api: Api) => {
    if (!api.score || output.current !== "midi") return;
    const { muted, solo, volumes } = mixRef.current;
    const tracks = api.score.tracks;
    for (const track of tracks)
      api.changeTrackVolume([track], (volumes[track.index] ?? 100) / 100);
    api.changeTrackMute(tracks, false);
    api.changeTrackMute(
      tracks.filter(
        (track) =>
          muted.has(track.index) || (solo.size > 0 && !solo.has(track.index)),
      ),
      true,
    );
  }, []);

  const subscribe = useCallback(
    (api: Api, alphaTab: AlphaModule, active: () => boolean) => {
      engine.current = alphaTab;
      const saved = getPlayerSettings();
      api.masterVolume = saved.masterVolume / 100;
      api.playbackSpeed = saved.speed;
      if (output.current === "virtual") connect(api);
      api.scoreLoaded.on((score) => {
        if (!active()) return;
        const volumes: Record<number, number> = {};
        const pans: Record<number, number> = {};
        for (const track of score.tracks) {
          volumes[track.index] = Math.round(
            (Math.max(0, Math.min(16, track.playbackInfo.volume)) / 16) * 100,
          );
          pans[track.index] = scorePan(track.playbackInfo.balance);
          track.playbackInfo.volume = 127 / 8;
        }
        const nextMix = { ...initialMix(), volumes, pans };
        mixRef.current = nextMix;
        setMix(nextMix);
        applyStemMix(nextMix);
        setAllTracks(score.tracks);
        setTitle(score.title || "Untitled score");
        setArtist(score.artist || score.subTitle || "Your practice session");
        setBars(score.masterBars.length);
        setTimeline(noTimeline);
        setEngineState("loading");
        setPlaybackSpeed(api, getPlayerSettings().speed);
        hasActivePosition.current = false;
        awaitingMidiPosition.current = true;
        restoreTick.current = null;
        playhead.reset();
        const staff = preferredStaff(score.tracks);
        if (!staff) {
          staffRef.current = null;
          setEngineState("error");
          setError("This score has no pitched instrument tracks.");
          return;
        }
        setStaff(api, staff);
        if (output.current === "virtual") void prepare(scoreSource.current);
      });
      api.playerReady.on(() => {
        if (!active() || !staffRef.current) return;
        setEngineState("ready");
        queueMicrotask(() => {
          if (active()) applyMidiMix(api);
        });
      });
      api.midiLoaded.on((event) => {
        if (!active() || !staffRef.current) return;
        awaitingMidiPosition.current = true;
        if (api.tickCache)
          setTimeline(buildPracticeTimeline(api.tickCache, staffRef.current));
        setTempo(event.originalTempo);
        playhead.update(
          {
            time: event.currentTime,
            total: event.endTime,
            tick: event.currentTick,
            tempo: event.originalTempo,
          },
          frameAt(api, event.currentTick),
        );
        const mode = output.current;
        const score = api.score;
        queueMicrotask(() => {
          if (!active() || api.score !== score || output.current !== mode)
            return;
          // alphaTab seeks back to zero and loads authored backing-track sync points after midiLoaded.
          if (mode === "virtual") api.player?.updateSyncPoints([]);
          const tick = restoreTick.current;
          if (tick !== null) {
            restoreTick.current = null;
            awaitingMidiPosition.current = false;
            api.tickPosition = tick;
          }
        });
        if (api.isReadyForPlayback) {
          applyMidiMix(api);
          setEngineState("ready");
        }
      });
      api.playerPositionChanged.on((event) => {
        if (!active()) return;
        if (
          api.playerState === alphaTab.synth.PlayerState.Playing ||
          (event.isSeek && !awaitingMidiPosition.current)
        )
          hasActivePosition.current = true;
        awaitingMidiPosition.current = false;
        const frame = frameAt(api, event.currentTick);
        if (event.originalTempo !== playhead.position().tempo)
          setTempo(event.originalTempo);
        playhead.update(
          {
            time: event.currentTime,
            total: event.endTime,
            tick: event.currentTick,
            tempo: event.originalTempo,
          },
          frame,
        );
        if (event.isSeek && frame) {
          const bounds = api.boundsLookup?.findMasterBarByIndex(frame.barIndex);
          if (bounds)
            scoreScroll.current?.scrollTo({ left: bounds.realBounds.x });
        }
      });
      api.playerStateChanged.on((event) => {
        if (!active()) return;
        setPlaying(event.state === alphaTab.synth.PlayerState.Playing);
        if (event.stopped) {
          hasActivePosition.current = false;
          const frame = frameAt(api, api.tickPosition);
          if (frame) playhead.setFrame(frame);
        }
      });
      api.playerFinished.on(() => {
        if (!active()) return;
        hasActivePosition.current = false;
        playhead.setFrame({ ...playhead.frame(), notes: [], guideNotes: [] });
      });
      api.error.on((event) => {
        if (!active()) return;
        console.error("Score engine error", event);
        setError(
          "There was a problem loading or playing this score. Try reloading the page or choosing a different score.",
        );
        setEngineState("error");
      });
    },
    [
      applyMidiMix,
      applyStemMix,
      connect,
      frameAt,
      playhead,
      prepare,
      setPlaybackSpeed,
      setStaff,
    ],
  );

  const initialSoundFont = useCallback(() => {
    output.current = getPlayerSettings().outputMode;
    return output.current === "midi" ? SOUNDFONT : null;
  }, []);
  const { apiRef, engineLoaded, initializing } = useAlphaTab(
    host,
    scoreScroll,
    subscribe,
    dispose,
    setError,
    initialSoundFont,
  );
  const ready =
    engineState === "ready" &&
    (outputMode === "midi" || audio.status === "ready");
  const loading =
    pendingFileName !== null ||
    initializing ||
    (engineState !== "error" &&
      !(outputMode === "virtual" && audio.status === "error") &&
      (engineState === "loading" ||
        (outputMode === "virtual" && audio.status === "loading")));
  const available = ready && !loading && tracks.length > 0;

  const togglePlayback = useCallback(() => {
    const api = apiRef.current;
    if (!api || !available) return;
    try {
      if (api.playerState === engine.current?.synth.PlayerState.Playing)
        api.pause();
      else if (!api.play())
        setError(
          "Playback could not start. Wait for audio to finish preparing, then try again.",
        );
    } catch (cause) {
      console.error("Playback failed", cause);
      setError("We couldn't start playback. Please try again.");
    }
  }, [apiRef, available]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.closest("input, select, textarea, button, a") ||
          target.isContentEditable)
      )
        return;
      if (event.code === "Space") {
        event.preventDefault();
        togglePlayback();
      }
    };
    document.addEventListener("keydown", keydown);
    return () => document.removeEventListener("keydown", keydown);
  }, [togglePlayback]);

  function beginScore(api: Api, nextSource: ScoreSource, name: string) {
    api.pause();
    api.stop();
    clear();
    scoreSource.current = nextSource;
    setSource(name);
    setError("");
    setEngineState("loading");
  }

  async function importFile(file: File) {
    const api = apiRef.current;
    const alphaTab = engine.current;
    if (!api || !alphaTab) return;
    setError("");
    if (!/\.(gp[3-8]?|gpx|xml|musicxml|mxl)$/i.test(file.name)) {
      setError(
        "Choose a Guitar Pro (.gp, .gp3-8, .gpx) or MusicXML (.xml, .musicxml, .mxl) file.",
      );
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setError("This file is larger than 20 MB. Choose a smaller score.");
      return;
    }
    const request = ++importRequest.current;
    setPendingFileName(file.name);
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      if (request !== importRequest.current || api !== apiRef.current) return;
      const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(
        data,
        api.settings,
      );
      const staff = preferredStaff(score.tracks);
      if (!staff) {
        setError(
          "This score has no pitched instrument tracks. Import a guitar or other pitched score.",
        );
        return;
      }
      beginScore(api, { kind: "file", file }, file.name);
      api.renderScore(score, [staff.track.index]);
    } catch (cause) {
      if (request !== importRequest.current || api !== apiRef.current) return;
      console.error("Score import failed", cause);
      setError("We couldn't open that score. Check the file and try again.");
    } finally {
      if (request === importRequest.current && api === apiRef.current)
        setPendingFileName(null);
    }
  }

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) void importFile(file);
    event.target.value = "";
  }

  function activateStaff(staff: Staff, choice?: InstrumentKind | "auto") {
    if (apiRef.current) setStaff(apiRef.current, staff, choice);
  }

  function selectTrack(index: number) {
    const api = apiRef.current;
    const track = tracks.find((track) => track.index === index);
    const staff = track?.staves.find((staff) => !staff.isPercussion);
    if (!api || !track || !staff) return;
    setError("");
    setStaff(api, staff);
    api.renderTracks([track]);
  }

  function setPlaybackMode(mode: OutputMode) {
    const api = apiRef.current;
    const alphaTab = engine.current;
    if (!api?.score || !alphaTab) return;
    setError("");
    if (mode === output.current) {
      if (mode === "virtual") void prepare(scoreSource.current);
      return;
    }
    const tick = api.tickPosition;
    api.pause();
    setPlaying(false);
    restoreTick.current = tick;
    output.current = mode;
    updatePlayerSettings({ outputMode: mode });
    setEngineState("loading");
    if (mode === "midi") cancelLoading();
    api.settings.player.playerMode =
      mode === "midi"
        ? alphaTab.PlayerMode.EnabledSynthesizer
        : alphaTab.PlayerMode.EnabledExternalMedia;
    api.settings.player.soundFont = mode === "midi" ? SOUNDFONT : null;
    try {
      api.updateSettings();
      if (mode === "virtual") {
        connect(api);
        void prepare(scoreSource.current);
      }
    } catch (cause) {
      console.error("Could not switch playback sound", cause);
      setError("We couldn't switch playback sound. Try the other sound mode.");
      setEngineState("error");
    }
  }

  function updateMix(next: Mix) {
    mixRef.current = next;
    setMix(next);
    applyStemMix(next);
    if (apiRef.current) applyMidiMix(apiRef.current);
  }

  function toggleTrack(index: number, kind: "mute" | "solo") {
    const key = kind === "mute" ? "muted" : "solo";
    const selected = new Set(mixRef.current[key]);
    if (selected.has(index)) selected.delete(index);
    else selected.add(index);
    updateMix({ ...mixRef.current, [key]: selected });
  }

  function seek(tick: number) {
    if (apiRef.current) apiRef.current.tickPosition = tick;
  }

  function seekTime(milliseconds: number) {
    if (apiRef.current) apiRef.current.timePosition = milliseconds;
  }

  function reloadDemo() {
    const api = apiRef.current;
    if (!api) return;
    importRequest.current++;
    setPendingFileName(null);
    beginScore(api, demo, "Original demo study");
    api.tex(DEMO);
  }

  const staves =
    tracks
      .find((track) => track.index === selectedTrack)
      ?.staves.filter((staff) => !staff.isPercussion) ?? [];
  const instrument =
    instrumentChoice === "auto" ? detected.kind : instrumentChoice;
  const instrumentLabel = INSTRUMENT_SPECS[instrument].label;
  const frets = Math.max(INSTRUMENT_SPECS[instrument].frets, usedFrets);
  const fretboardProps = useMemo(
    () => ({ tuning, frets, capo, instrument, labels }),
    [tuning, frets, capo, instrument, labels],
  );

  return (
    <div className="mx-auto max-w-screen-2xl">
      <PlayerHeader
        engineLoaded={engineLoaded}
        loading={loading}
        input={input}
      />
      <main className="px-4 lg:px-6">
        <ScoreImporter
          engineLoaded={engineLoaded}
          loading={loading}
          dragging={dragging}
          input={input}
          chooseFile={chooseFile}
          setDragging={setDragging}
          importFile={(file) => void importFile(file)}
        />
        {error && (
          <div
            className="mb-5 flex justify-between gap-5 rounded-md border border-[#8e5846] bg-[#34251d] px-4 py-3.5 text-xs text-[#ffccae]"
            role="alert"
          >
            <span>{error}</span>
            <button
              className="underline"
              aria-label="Dismiss error"
              onClick={() => setError("")}
            >
              Dismiss
            </button>
          </div>
        )}
        <section
          className="overflow-hidden rounded-xl border border-border bg-panel shadow-xl"
          aria-label="Guitar practice player"
        >
          <PlayerControls
            title={title}
            artist={artist}
            source={source}
            tempo={tempo}
            tracks={tracks}
            allTracks={allTracks}
            staves={staves}
            selectedTrack={selectedTrack}
            selectedStaff={selectedStaff}
            instrumentChoice={instrumentChoice}
            detected={detected}
            outputMode={outputMode}
            masterVolume={masterVolume}
            midiReady={allTracks.length > 0}
            loading={loading}
            ready={ready}
            playing={playing}
            speed={speed}
            muted={mix.muted}
            solo={mix.solo}
            volumes={mix.volumes}
            pans={mix.pans}
            view={view}
            showUpcomingNotes={showUpcomingNotes}
            labels={labels}
            instrumentLabel={instrumentLabel}
            tuning={tuning}
            capo={capo}
            available={available}
            staffRef={staffRef}
            selectTrack={selectTrack}
            activateStaff={activateStaff}
            setPlaybackMode={setPlaybackMode}
            setMasterVolume={(volume) => {
              updatePlayerSettings({ masterVolume: volume });
              if (apiRef.current) apiRef.current.masterVolume = volume / 100;
            }}
            toggleTrack={toggleTrack}
            setTrackVolume={(index, volume) =>
              updateMix({
                ...mixRef.current,
                volumes: { ...mixRef.current.volumes, [index]: volume },
              })
            }
            setTrackPan={(index, pan) =>
              updateMix({
                ...mixRef.current,
                pans: { ...mixRef.current.pans, [index]: pan },
              })
            }
            setView={(view) => updatePlayerSettings({ view })}
            setShowUpcomingNotes={(showUpcomingNotes) =>
              updatePlayerSettings({ showUpcomingNotes })
            }
            setLabels={(labels) => updatePlayerSettings({ labels })}
            setSpeed={(value) => {
              if (apiRef.current) setPlaybackSpeed(apiRef.current, value);
              updatePlayerSettings({ speed: value });
            }}
            togglePlayback={togglePlayback}
            restart={() => apiRef.current?.stop()}
          />
          <PlayerFretboard
            view={view}
            fretboardProps={fretboardProps}
            playhead={playhead}
            bars={bars}
            loading={loading}
            loadingDetail={
              pendingFileName ??
              (outputMode === "virtual" &&
              audio.status === "loading" &&
              audio.total
                ? `Preparing tracks: ${audio.loaded}/${audio.total}`
                : source)
            }
            showUpcomingNotes={showUpcomingNotes}
            inferred={inferred}
            fallbackTuning={fallbackTuning}
            unmapped={unmapped}
            instrumentLabel={instrumentLabel}
          />
          <PlayerTimeline
            playhead={playhead}
            timeline={timeline}
            speed={speed}
            available={available}
            ready={ready}
            seek={seek}
            seekTime={seekTime}
          />
          <div
            ref={scoreScroll}
            className="mx-6 mb-6 min-h-40 max-h-96 overflow-auto rounded-md bg-[#eeeede] text-[#233020] scheme-light [container-type:inline-size] max-md:mx-3 max-md:mb-3 max-md:max-h-80"
            role="region"
            aria-label="Scrollable score"
            tabIndex={0}
          >
            <div className="flex w-max min-w-full">
              <div ref={host} className="min-w-144 shrink-0 px-2" />
              <div className="w-[100cqw] shrink-0" aria-hidden="true" />
            </div>
          </div>
        </section>
        <PracticeTip
          engineLoaded={engineLoaded}
          loading={loading}
          reloadDemo={reloadDemo}
        />
      </main>
      <PlayerFooter />
    </div>
  );
}
