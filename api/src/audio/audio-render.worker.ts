import * as alphaTab from '@coderline/alphatab';
import { parentPort, workerData } from 'node:worker_threads';
import { Synthesizer as FluidSynth } from 'js-synthesizer';
import { createTrackMidi, InvalidRenderRequestError } from './track-midi';
import { createMp3Stream, encodeMp3, SAMPLE_RATE } from './mp3';
import type { AudioJob, AudioResult, StemPan } from './audio-job';
import { initializeSoundfonts } from './soundfont';

interface WorkerConfiguration {
  soundfontPath: string;
}

const configuration = workerData as WorkerConfiguration;
const MAX_RENDER_SECONDS = 10 * 60;
const workerPort = (() => {
  const port = parentPort;
  if (!port)
    throw new Error('Audio renderer worker must run in a worker thread.');
  return port;
})();
let acknowledgeChunk: (() => void) | undefined;

let soundfonts: ReturnType<typeof initializeSoundfonts> | undefined;

async function createSynthesizer(): Promise<FluidSynth> {
  const loadSoundfonts = await (soundfonts ??= initializeSoundfonts(
    configuration.soundfontPath,
  ));
  const synth = new FluidSynth();
  synth.init(SAMPLE_RATE);
  try {
    loadSoundfonts(synth);
    return synth;
  } catch (error) {
    synth.close();
    throw error;
  }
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

function midiDurationSeconds(midiFile: alphaTab.midi.MidiFile) {
  let lastTick = 0;
  let tempo = 500_000;
  let microseconds = 0;
  for (const event of midiFile.events) {
    microseconds += ((event.tick - lastTick) * tempo) / midiFile.division;
    lastTick = event.tick;
    if (event instanceof alphaTab.midi.TempoChangeEvent)
      tempo = event.microSecondsPerQuarterNote;
  }
  return microseconds / 1_000_000 + 2;
}

async function render(
  score: alphaTab.model.Score,
  track: number,
  settings: alphaTab.Settings,
): Promise<Buffer> {
  const midiFile = createTrackMidi(score, [track], settings, [[track, 100]]);
  const seconds = midiDurationSeconds(midiFile);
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
  const synth = await createSynthesizer();
  try {
    await synth.resetPlayer();
    synth.midiSystemReset();

    const midiData = new Uint8Array(midiBytes);
    await synth.addSMFDataToPlayer(midiData.buffer);
    await synth.playPlayer();
    return await encodeMp3(
      renderFrames(synth, Math.ceil(seconds * SAMPLE_RATE)),
    );
  } finally {
    synth.close();
  }
}

const ROUND_ROBIN_FRAMES = SAMPLE_RATE;

async function renderBatch(
  score: alphaTab.model.Score,
  tracks: number[],
  settings: alphaTab.Settings,
  pan: StemPan,
): Promise<void> {
  const sessions: {
    track: number;
    synth: FluidSynth;
    encoder: Awaited<ReturnType<typeof createMp3Stream>>;
    framesRemaining: number;
  }[] = [];

  try {
    for (const track of [...tracks].sort((a, b) => a - b)) {
      const midiFile = createTrackMidi(
        score,
        [track],
        settings,
        [[track, 100]],
        pan,
      );
      const seconds = midiDurationSeconds(midiFile);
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

      const synth = await createSynthesizer();
      try {
        await synth.resetPlayer();
        synth.midiSystemReset();
        const midiData = new Uint8Array(midiBytes);
        await synth.addSMFDataToPlayer(midiData.buffer);
        await synth.playPlayer();
        sessions.push({
          track,
          synth,
          encoder: await createMp3Stream(),
          framesRemaining: Math.ceil(seconds * SAMPLE_RATE),
        });
      } catch (error) {
        synth.close();
        throw error;
      }
    }

    while (sessions.length) {
      for (const session of [...sessions]) {
        const frameCount = Math.min(
          ROUND_ROBIN_FRAMES,
          session.framesRemaining,
        );
        const chunks = renderFrames(session.synth, frameCount);
        let encoded = Buffer.alloc(0);
        for (const block of chunks) {
          const bytes = session.encoder.encode(block);
          if (bytes.length) encoded = Buffer.concat([encoded, bytes]);
        }
        session.framesRemaining -= frameCount;
        if (session.framesRemaining === 0) {
          encoded = Buffer.concat([encoded, session.encoder.finalize()]);
          session.synth.close();
          sessions.splice(sessions.indexOf(session), 1);
        }
        if (encoded.length) {
          await new Promise<void>((resolve, reject) => {
            acknowledgeChunk = resolve;
            const audio = Uint8Array.from(encoded);
            try {
              workerPort.postMessage(
                { track: session.track, chunk: audio.buffer },
                [audio.buffer],
              );
            } catch (error) {
              acknowledgeChunk = undefined;
              reject(
                error instanceof Error
                  ? error
                  : new Error('Could not send a rendered audio chunk.'),
              );
            }
          });
        }
        if (session.framesRemaining === 0)
          workerPort.postMessage({ trackDone: session.track });
      }
    }
    workerPort.postMessage({ done: true } satisfies AudioResult);
  } finally {
    for (const session of sessions) session.synth.close();
  }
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
        tracks: score.tracks.map((track) => {
          const midiFile = createTrackMidi(score, [track.index], settings, [
            [track.index, 100],
          ]);
          return {
            index: track.index,
            name: track.name,
            isPercussion: track.staves.every((staff) => staff.isPercussion),
            durationMs: Math.ceil(midiDurationSeconds(midiFile) * 1000),
          };
        }),
      } satisfies AudioResult);
      return;
    }
    if (message.kind === 'renderBatch') {
      if (
        !message.tracks.length ||
        new Set(message.tracks).size !== message.tracks.length
      )
        throw new InvalidRenderRequestError('Select at least one track.');
      await renderBatch(score, message.tracks, settings, message.pan);
    } else {
      const audio = await render(score, message.track, settings);
      const audioBytes = Uint8Array.from(audio);
      workerPort.postMessage(
        { audio: audioBytes.buffer } satisfies AudioResult,
        [audioBytes.buffer],
      );
    }
  } catch (error) {
    if (error instanceof InvalidRenderRequestError) {
      postError('bad-request', error.message);
      return;
    }
    console.error(
      'Audio rendering failed:',
      error instanceof Error ? error.message : 'Unknown error',
    );
    postError('internal', 'Audio rendering failed.');
  }
}

workerPort.on('message', (message: AudioJob | { kind: 'continue' }) => {
  if ('kind' in message && message.kind === 'continue') {
    const acknowledge = acknowledgeChunk;
    acknowledgeChunk = undefined;
    acknowledge?.();
    return;
  }
  void handleRenderMessage(message);
});
