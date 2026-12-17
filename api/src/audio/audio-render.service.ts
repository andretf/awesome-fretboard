import {
  BadRequestException,
  GatewayTimeoutException,
  Injectable,
  InternalServerErrorException,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type {
  AudioJob,
  AudioResult,
  ScoreSource,
  StemPan,
  TrackInfo,
} from './audio-job';
import { getSoundfontPath } from './soundfont-path';

export function positiveEnv(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1)
    throw new Error(`${name} must be a positive integer.`);
  return value;
}

type Job = {
  request: AudioJob;
  resolve: (result: AudioResult) => void;
  reject: (error: Error) => void;
  onChunk?: (track: number, chunk: Buffer) => void | Promise<void>;
  onTrackDone?: (track: number) => void;
  signal?: AbortSignal;
  onAbort: () => void;
};
type Slot = {
  worker: Worker;
  job?: Job;
  timer?: NodeJS.Timeout;
  retired?: boolean;
};

@Injectable()
export class AudioRenderService implements OnModuleDestroy {
  private readonly logger = new Logger(AudioRenderService.name);
  private readonly workerLimit = positiveEnv('RENDER_WORKERS', 2);
  private readonly queueLimit = positiveEnv('RENDER_QUEUE_LIMIT', 16);
  private readonly timeout = positiveEnv('RENDER_TIMEOUT_MS', 45_000);
  private readonly soundfontPath = getSoundfontPath();
  private readonly slots = new Set<Slot>();
  private readonly queue: Job[] = [];
  private closed = false;

  async inspect(
    source: ScoreSource,
    signal?: AbortSignal,
  ): Promise<TrackInfo[]> {
    const result = await this.submit({ ...source, kind: 'inspect' }, signal);
    if ('tracks' in result) return result.tracks;
    throw new InternalServerErrorException('Missing track metadata.');
  }

  async render(
    source: ScoreSource,
    track: number,
    signal?: AbortSignal,
  ): Promise<Buffer> {
    const result = await this.submit(
      { ...source, kind: 'render', track },
      signal,
    );
    if ('audio' in result) return Buffer.from(result.audio);
    throw new InternalServerErrorException('Missing rendered audio.');
  }

  async renderTracks(
    source: ScoreSource,
    tracks: number[],
    onChunk: (track: number, chunk: Buffer) => void | Promise<void>,
    onTrackDone: (track: number) => void,
    pan: StemPan = 'score',
    signal?: AbortSignal,
  ): Promise<void> {
    const result = await this.submit(
      { ...source, kind: 'renderBatch', tracks, pan },
      signal,
      onChunk,
      onTrackDone,
    );
    if (!('done' in result))
      throw new InternalServerErrorException('Missing rendered audio.');
  }

  private submit(
    request: AudioJob,
    signal?: AbortSignal,
    onChunk?: (track: number, chunk: Buffer) => void | Promise<void>,
    onTrackDone?: (track: number) => void,
  ): Promise<AudioResult> {
    if (signal?.aborted)
      return Promise.reject(new Error('Audio request cancelled.'));
    if (this.closed || this.queue.length >= this.queueLimit)
      throw new ServiceUnavailableException('The audio renderer is busy.');

    return new Promise((resolveResult, reject) => {
      const job: Job = {
        request,
        signal,
        onChunk,
        onTrackDone,
        resolve: resolveResult,
        reject,
        onAbort: () => {
          const index = this.queue.indexOf(job);
          if (index !== -1) {
            this.queue.splice(index, 1);
            reject(new Error('Audio request cancelled.'));
          }
        },
      };
      signal?.addEventListener('abort', job.onAbort, { once: true });
      this.queue.push(job);
      this.drain();
    });
  }

  private drain() {
    while (!this.closed && this.queue.length) {
      let slot = [...this.slots].find((item) => !item.job && !item.retired);
      if (!slot && this.slots.size >= this.workerLimit) return;
      const job = this.queue.shift()!;
      job.signal?.removeEventListener('abort', job.onAbort);
      try {
        slot ??= this.createSlot();
        const activeSlot = slot;
        slot.job = job;
        this.armTimeout(activeSlot);
        slot.worker.postMessage(job.request);
      } catch (error) {
        if (slot) this.retire(slot, error);
        else {
          this.logger.error('Could not spawn the audio worker.', error);
          job.reject(
            new InternalServerErrorException(
              'Could not start the audio renderer.',
            ),
          );
        }
      }
    }
  }

  private createSlot(): Slot {
    const worker = new Worker(join(__dirname, 'audio-render.worker.js'), {
      workerData: { soundfontPath: this.soundfontPath },
    });
    const slot: Slot = { worker };
    this.slots.add(slot);
    worker.on('message', (result: AudioResult) => {
      const job = slot.job;
      if (!job || slot.retired || !this.slots.has(slot)) return;
      if ('error' in result) {
        clearTimeout(slot.timer);
        slot.job = undefined;
        if (result.error.kind === 'bad-request')
          job.reject(new BadRequestException(result.error.message));
        else {
          this.logger.error(result.error.message);
          job.reject(
            new InternalServerErrorException('Audio rendering failed.'),
          );
        }
        this.drain();
      } else if ('chunk' in result) {
        this.armTimeout(slot);
        void Promise.resolve()
          .then(() => job.onChunk?.(result.track, Buffer.from(result.chunk)))
          .then(() => {
            if (slot.job !== job || slot.retired) return;
            this.armTimeout(slot);
            slot.worker.postMessage({ kind: 'continue' });
          })
          .catch((error: unknown) => this.retire(slot, error));
      } else if ('trackDone' in result) {
        this.armTimeout(slot);
        try {
          job.onTrackDone?.(result.trackDone);
        } catch (error) {
          this.retire(slot, error);
        }
      } else {
        clearTimeout(slot.timer);
        slot.job = undefined;
        job.resolve(result);
        this.drain();
      }
    });
    worker.on('error', (error) => this.retire(slot, error));
    worker.on('exit', (code) =>
      this.retire(slot, new Error(`Audio worker exited with code ${code}.`)),
    );
    return slot;
  }

  private armTimeout(slot: Slot) {
    clearTimeout(slot.timer);
    slot.timer = setTimeout(() => {
      this.retire(
        slot,
        new GatewayTimeoutException('Audio rendering timed out.'),
      );
    }, this.timeout);
  }

  private retire(slot: Slot, cause: unknown) {
    if (!this.slots.has(slot) || slot.retired) return;
    slot.retired = true;
    clearTimeout(slot.timer);
    this.logger.error('Audio worker stopped.', cause);
    slot.job?.reject(
      cause instanceof GatewayTimeoutException
        ? cause
        : new InternalServerErrorException('The audio renderer stopped.'),
    );
    slot.job = undefined;
    void slot.worker
      .terminate()
      .catch((error: unknown) => {
        this.logger.error('Could not terminate the audio worker.', error);
      })
      .finally(() => {
        this.slots.delete(slot);
        this.drain();
      });
  }

  async onModuleDestroy() {
    this.closed = true;
    const error = new ServiceUnavailableException(
      'The audio renderer is shutting down.',
    );
    for (const job of this.queue.splice(0)) {
      job.signal?.removeEventListener('abort', job.onAbort);
      job.reject(error);
    }
    const slots = [...this.slots];
    this.slots.clear();
    await Promise.all(
      slots.map(({ worker, job, timer }) => {
        clearTimeout(timer);
        job?.reject(error);
        return worker.terminate();
      }),
    );
  }
}
