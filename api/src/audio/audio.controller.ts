import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  OnModuleDestroy,
  Optional,
  Param,
  Post,
  Query,
  Res,
  ServiceUnavailableException,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { createHash } from 'node:crypto';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import { AudioRenderService, positiveEnv } from './audio-render.service';
import type { ScoreSource, StemPan, TrackInfo } from './audio-job';
import { AudioCache } from './audio-cache';
import { UploadScoreDto } from './render-audio.dto';
import { SCORE_STORE, ScoreStore } from './score-store';

const MAX_SCORE_BYTES = 20 * 1024 * 1024;
const MAX_ALPHA_TEX_LENGTH = 500_000;
const SUPPORTED_SCORE_EXTENSION = /\.(?:gp[3-8]?|gpx|xml|musicxml|mxl)$/i;
const CACHED_SLICE_BYTES = 12_000; // One second at 96 kbps.

function parseStemPan(value: unknown): StemPan {
  if (value === undefined || value === 'score') return 'score';
  if (value === 'center') return 'center';
  throw new BadRequestException('Pan must be score or center.');
}

type Score = { id: string; tracks: TrackInfo[] };
type CachedScore = Score & { source?: ScoreSource };
type TrackOutput = {
  chunks: Buffer[];
  complete?: Buffer;
  error?: Error;
  persist?: Promise<void>;
  changed?: Promise<void>;
  notify?: () => void;
};
type RenderBatch = {
  outputs: Map<number, TrackOutput>;
  finished: Promise<void>;
};

function waitForTrackUpdate(output: TrackOutput) {
  return (output.changed ??= new Promise<void>((resolve) => {
    output.notify = () => {
      output.changed = undefined;
      output.notify = undefined;
      resolve();
    };
  }));
}

// Read from the same chunks used to build the cached stem. HTTP backpressure
// pauses this reader, not the renderer or the other tracks.
async function* readTrack(output: TrackOutput, sliceBytes?: number) {
  let index = 0;
  let offset = 0;
  for (;;) {
    if (output.error) throw output.error;
    if (output.complete) {
      while (offset < output.complete.length) {
        const end = sliceBytes ? offset + sliceBytes : output.complete.length;
        yield output.complete.subarray(offset, end);
        offset = end;
      }
      return;
    }
    const chunk = output.chunks[index];
    if (chunk) {
      index++;
      offset += chunk.length;
      yield chunk;
    } else await waitForTrackUpdate(output);
  }
}

async function* readStems(outputs: Map<number, TrackOutput>) {
  const readers = new Map(
    [...outputs].map(([track, output]) => [
      track,
      readTrack(output, CACHED_SLICE_BYTES),
    ]),
  );
  while (readers.size) {
    for (const [track, reader] of readers) {
      const { value, done } = await reader.next();
      const header = Buffer.alloc(6);
      header.writeUInt16BE(track);
      header.writeUInt32BE(done ? 0 : value.length, 2);
      yield header;
      if (done) readers.delete(track);
      else yield value;
    }
  }
}

@Controller('scores')
export class AudioController implements OnModuleDestroy {
  private readonly scores = new AudioCache<CachedScore>(
    positiveEnv('SCORE_CACHE_BYTES', 64 * 1024 * 1024),
    positiveEnv('AUDIO_CACHE_TTL_MS', 30 * 60_000),
  );
  private readonly stems = new AudioCache<Buffer>(
    positiveEnv('STEM_CACHE_BYTES', 128 * 1024 * 1024),
    positiveEnv('AUDIO_CACHE_TTL_MS', 30 * 60_000),
  );
  private readonly renderBatches = new Map<string, Promise<RenderBatch>>();

  constructor(
    private readonly renderer: AudioRenderService,
    @Optional()
    @Inject(SCORE_STORE)
    private readonly store: ScoreStore | null = null,
  ) {}

  onModuleDestroy() {
    this.scores.close();
    this.stems.close();
  }

  @Post()
  @UseInterceptors(
    FileInterceptor('score', {
      limits: {
        fileSize: MAX_SCORE_BYTES,
        files: 1,
        fields: 1,
        fieldSize: MAX_ALPHA_TEX_LENGTH,
      },
      fileFilter: (_request, file, callback) => {
        if (!SUPPORTED_SCORE_EXTENSION.test(file.originalname)) {
          callback(
            new BadRequestException('Use a Guitar Pro or MusicXML score file.'),
            false,
          );
        } else callback(null, true);
      },
    }),
  )
  @HttpCode(HttpStatus.OK)
  async upload(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() { alphaTex }: UploadScoreDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Score> {
    if (Boolean(file) === Boolean(alphaTex))
      throw new BadRequestException(
        'Provide exactly one score file or alphaTex value.',
      );
    const source: ScoreSource = file
      ? { scoreBytes: file.buffer }
      : { alphaTex: (alphaTex ?? '').replace(/\r\n?/g, '\n') };
    const bytes =
      'scoreBytes' in source
        ? source.scoreBytes
        : Buffer.from(source.alphaTex, 'utf8');
    const id = createHash('sha256')
      .update(file ? 'file\0' : 'alphaTex\0')
      .update(bytes)
      .digest('hex');
    response.setHeader('Cache-Control', 'no-store');
    const cached = this.scores.get(id);
    if (cached?.source) return { id, tracks: cached.tracks };
    const stored = cached?.tracks ?? (await this.store?.readTracks(id));
    if (stored) {
      this.cacheScore({ id, tracks: stored, source }, bytes.length);
      return { id, tracks: stored };
    }
    const abort = new AbortController();
    const disconnect = () => abort.abort();
    response.once('close', disconnect);
    try {
      const tracks = await this.renderer.inspect(source, abort.signal);
      const persisted = this.store?.writeScore(id, source, tracks);
      if (!this.cacheScore({ id, tracks, source }, bytes.length) && !persisted)
        throw new BadRequestException(
          'This score exceeds the server score cache capacity.',
        );
      await persisted;
      return { id, tracks };
    } catch (error) {
      if (error instanceof ServiceUnavailableException)
        response.setHeader('Retry-After', '2');
      throw error;
    } finally {
      response.off('close', disconnect);
    }
  }

  @Get(':id')
  @Throttle({ default: { ttl: 60_000, limit: 360 } })
  async manifest(
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Score> {
    response.setHeader('Cache-Control', 'no-store');
    const { tracks } = await this.findScore(id);
    return { id, tracks };
  }

  @Get(':id/audio')
  @Throttle({ default: { ttl: 60_000, limit: 360 } })
  async audioBatch(
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
    @Query('pan') panQuery?: unknown,
  ): Promise<StreamableFile> {
    const pan = parseStemPan(panQuery);
    const score = await this.findScore(id);
    const tracks = score.tracks.map(({ index }) => index).sort((a, b) => a - b);
    const cached = await Promise.all(
      tracks.map((track) => this.findStem(id, track, pan)),
    );
    const batch = cached.every(Boolean)
      ? undefined
      : await this.getRenderBatch(score, pan);
    const outputs = new Map<number, TrackOutput>();
    for (const [i, track] of tracks.entries()) {
      const complete = cached[i];
      outputs.set(
        track,
        complete ? { chunks: [], complete } : this.trackOutput(batch, track),
      );
    }
    // Surface renderer errors as HTTP status codes before streaming starts.
    const pending = [...outputs.values()].find((output) => !output.complete);
    if (pending) await this.waitForFirstChunk(pending, response);

    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(
      Readable.from(readStems(outputs), { objectMode: false }),
      { type: 'application/octet-stream' },
    );
  }

  @Get(':id/tracks/:index/audio')
  @Throttle({ default: { ttl: 60_000, limit: 360 } })
  async audio(
    @Param('id') id: string,
    @Param('index') index: string,
    @Res({ passthrough: true }) response: Response,
    @Query('pan') panQuery?: unknown,
  ): Promise<StreamableFile> {
    const pan = parseStemPan(panQuery);
    const score = await this.findScore(id);
    const track = Number(index);
    if (
      !/^\d{1,3}$/.test(index) ||
      !score.tracks.some((item) => item.index === track)
    )
      throw new NotFoundException('Track not found in this score.');

    const audio = await this.findStem(id, track, pan);
    const options = { type: 'audio/mpeg' };
    let file: StreamableFile;
    if (audio) file = new StreamableFile(audio, options);
    else {
      const batch = await this.getRenderBatch(score, pan);
      const output = this.trackOutput(batch, track);
      await this.waitForFirstChunk(output, response);
      file = output.complete
        ? new StreamableFile(output.complete, options)
        : new StreamableFile(
            Readable.from(readTrack(output), { objectMode: false }),
            options,
          );
    }

    response.setHeader('Cache-Control', 'private, max-age=1800');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return file;
  }

  private async findStem(id: string, track: number, pan: StemPan) {
    const key = `${id}:${pan}:${track}`;
    const audio =
      this.stems.get(key) ?? (await this.store?.readStem(id, track, pan));
    if (audio) this.stems.set(key, audio, audio.byteLength);
    return audio;
  }

  private trackOutput(batch: RenderBatch | undefined, track: number) {
    const output = batch?.outputs.get(track);
    if (!output) throw new NotFoundException('Track not found in this score.');
    return output;
  }

  private async waitForFirstChunk(output: TrackOutput, response: Response) {
    while (!output.chunks.length && !output.complete && !output.error)
      await waitForTrackUpdate(output);
    if (output.error) {
      if (output.error instanceof ServiceUnavailableException)
        response.setHeader('Retry-After', '2');
      throw output.error;
    }
  }

  private cacheScore(score: CachedScore, sourceBytes = 0) {
    return this.scores.set(
      score.id,
      score,
      sourceBytes + 2 * JSON.stringify(score.tracks).length + 256,
    );
  }

  private async findScore(id: string): Promise<CachedScore> {
    if (!/^[0-9a-f]{64}$/.test(id)) throw this.missingScore();
    const cached = this.scores.get(id);
    if (cached) return cached;
    const tracks = await this.store?.readTracks(id);
    if (!tracks) throw this.missingScore();
    const score = { id, tracks };
    this.cacheScore(score);
    return score;
  }

  private missingScore() {
    return new NotFoundException('Score not found. Upload it again.');
  }

  private getRenderBatch(
    score: CachedScore,
    pan: StemPan,
  ): Promise<RenderBatch> {
    const key = `${score.id}:${pan}`;
    const cached = this.renderBatches.get(key);
    if (cached) return cached;
    const pending = this.createRenderBatch(score, pan);
    this.renderBatches.set(key, pending);
    void pending
      .then((batch) => batch.finished)
      .catch(() => undefined)
      .finally(() => {
        if (this.renderBatches.get(key) === pending)
          this.renderBatches.delete(key);
      });
    return pending;
  }

  private async createRenderBatch(
    score: CachedScore,
    pan: StemPan,
  ): Promise<RenderBatch> {
    let source = score.source ?? this.scores.get(score.id)?.source;
    if (!source) {
      source = await this.store?.readSource(score.id);
      if (!source) throw this.missingScore();
      const bytes =
        'scoreBytes' in source
          ? source.scoreBytes.length
          : Buffer.byteLength(source.alphaTex);
      this.cacheScore({ ...score, source }, bytes);
    }

    const outputs = new Map<number, TrackOutput>();
    for (const { index } of score.tracks) outputs.set(index, { chunks: [] });
    const finished = this.renderer
      .renderTracks(
        source,
        [...outputs.keys()],
        (track, chunk) => {
          const output = outputs.get(track);
          if (!output)
            throw new Error(`Renderer returned unknown track ${track}.`);
          output.chunks.push(chunk);
          output.notify?.();
        },
        (track) => this.finishTrack(score.id, outputs, track, pan),
        pan,
      )
      .then(async () => {
        const writes: Promise<void>[] = [];
        for (const [track, output] of outputs) {
          if (!output.complete) this.finishTrack(score.id, outputs, track, pan);
          if (output.persist) writes.push(output.persist);
        }
        await Promise.all(writes);
      })
      .catch((error: unknown) => {
        const failure =
          error instanceof Error ? error : new Error('Audio rendering failed.');
        for (const output of outputs.values()) {
          if (output.complete) continue;
          output.error = failure;
          output.notify?.();
        }
      });
    return { outputs, finished };
  }

  private finishTrack(
    id: string,
    outputs: Map<number, TrackOutput>,
    track: number,
    pan: StemPan,
  ) {
    const output = outputs.get(track);
    if (!output) throw new Error(`Renderer completed unknown track ${track}.`);
    if (output.complete) return;
    output.complete = Buffer.concat(output.chunks);
    output.chunks = [];
    output.notify?.();
    this.stems.set(
      `${id}:${pan}:${track}`,
      output.complete,
      output.complete.byteLength,
    );
    output.persist = this.store?.writeStem(id, track, output.complete, pan);
  }
}
