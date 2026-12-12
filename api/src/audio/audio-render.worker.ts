import * as alphaTab from '@coderline/alphatab';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import {
  disableLogging,
  LogLevel,
  Synthesizer as FluidSynth,
} from 'js-synthesizer';
import { createTrackMidi, InvalidRenderRequestError } from './track-midi';
import { encodeMp3, SAMPLE_RATE } from './mp3';
import type { AudioJob, AudioResult } from './audio-job';

interface WorkerConfiguration {
  soundfontPath: string;
}

const configuration = workerData as WorkerConfiguration;
const MAX_RENDER_SECONDS = 10 * 60;
const nodeRequire = createRequire(__filename);
const fallbackSoundfontPath = resolve(
  dirname(nodeRequire.resolve('@coderline/alphatab')),
  'soundfont/sonivox.sf2',
);
const workerPort = (() => {
  const port = parentPort;
  if (!port)
    throw new Error('Audio renderer worker must run in a worker thread.');
  return port;
})();

let synthesizerPromise: Promise<FluidSynth> | undefined;

async function loadSoundfont(synth: FluidSynth, path: string): Promise<number> {
  const file = readFileSync(path);
  const data = new ArrayBuffer(file.byteLength);
  new Uint8Array(data).set(file);
  const id = await synth.loadSFont(data);
  if (id <= 0) throw new Error('Could not load a soundfont.');
  return id;
}

async function getSynthesizer(): Promise<FluidSynth> {
  if (!synthesizerPromise) {
    synthesizerPromise = (async () => {
      FluidSynth.initializeWithFluidSynthModule(
        nodeRequire('js-synthesizer/libfluidsynth'),
      );
      await FluidSynth.waitForWasmInitialized();
      disableLogging(LogLevel.Error);

      const synth = new FluidSynth();
      synth.init(SAMPLE_RATE);
      try {
        await loadSoundfont(synth, fallbackSoundfontPath);
        await loadSoundfont(synth, configuration.soundfontPath);
        return synth;
      } catch (error) {
        synth.close();
        throw error;
      }
    })();
  }
  return synthesizerPromise;
}

function* renderFrames(
  synth: FluidSynth,
  frameCount: number,
): Generator<readonly Float32Array[]> {
  let remaining = frameCount;
  while (remaining > 0) {
    const frames = Math.min(4_096, remaining);
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    synth.render([left, right]);

    yield [left, right];
    remaining -= frames;
  }
}

async function render(
  score: alphaTab.model.Score,
  track: number,
  settings: alphaTab.Settings,
): Promise<Buffer> {
  const midiFile = createTrackMidi(score, [track], settings, [[track, 100]]);
  let lastTick = 0;
  let tempo = 500_000;
  let microseconds = 0;
  for (const event of midiFile.events) {
    microseconds += ((event.tick - lastTick) * tempo) / midiFile.division;
    lastTick = event.tick;
    if (event instanceof alphaTab.midi.TempoChangeEvent)
      tempo = event.microSecondsPerQuarterNote;
  }
  const seconds = microseconds / 1_000_000 + 2;
  if (seconds > MAX_RENDER_SECONDS)
    throw new InvalidRenderRequestError(
      `Rendered audio exceeds ${MAX_RENDER_SECONDS / 60} minutes.`,
    );
  let midiBytes: Uint8Array;
  try {
    midiBytes = midiFile.toBinary();
  } catch {
    throw new InvalidRenderRequestError(
      'The score contains MIDI events that cannot be rendered.',
    );
  }
  const synth = await getSynthesizer();
  await synth.resetPlayer();
  synth.midiSystemReset();

  const midiData = new Uint8Array(midiBytes);
  await synth.addSMFDataToPlayer(midiData.buffer);
  await synth.playPlayer();
  return encodeMp3(renderFrames(synth, Math.ceil(seconds * SAMPLE_RATE)));
}

function postError(kind: 'bad-request' | 'internal', message: string): void {
  workerPort.postMessage({
    error: { kind, message },
  } satisfies AudioResult);
}

async function handleRenderMessage(message: AudioJob): Promise<void> {
  let score: alphaTab.model.Score;
  const settings = new alphaTab.Settings();
  try {
    score =
      'scoreBytes' in message
        ? alphaTab.importer.ScoreLoader.loadScoreFromBytes(
            message.scoreBytes,
            settings,
          )
        : alphaTab.importer.ScoreLoader.loadAlphaTex(
            message.alphaTex,
            settings,
          );
  } catch {
    postError('bad-request', 'Could not parse the provided score.');
    return;
  }

  try {
    if (message.kind === 'inspect') {
      if (
        score.masterBars.length > 500 ||
        score.tracks.length > 256 ||
        !score.tracks.length
      )
        throw new InvalidRenderRequestError(
          'Provide a score with at most 500 bars and 1–256 tracks.',
        );
      workerPort.postMessage({
        tracks: score.tracks.map((track) => ({
          index: track.index,
          name: track.name,
          isPercussion: track.staves.every((staff) => staff.isPercussion),
        })),
      } satisfies AudioResult);
      return;
    }
    const audio = await render(score, message.track, settings);
    const audioBytes = Uint8Array.from(audio);
    workerPort.postMessage({ audio: audioBytes.buffer } satisfies AudioResult, [
      audioBytes.buffer,
    ]);
  } catch (error) {
    if (error instanceof InvalidRenderRequestError) {
      postError('bad-request', error.message);
      return;
    }
    console.error(
      'Audio rendering failed:',
      error instanceof Error ? error.name : 'Unknown error',
    );
    postError('internal', 'Audio rendering failed.');
  }
}

workerPort.on('message', (message: AudioJob) => {
  void handleRenderMessage(message);
});
