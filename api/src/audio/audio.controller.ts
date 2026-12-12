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
import { AudioRenderService, positiveEnv } from './audio-render.service';
import type { ScoreSource, TrackInfo } from './audio-job';
import { AudioCache } from './audio-cache';
import { UploadScoreDto } from './render-audio.dto';
import { SCORE_STORE, ScoreStore } from './score-store';

const MAX_SCORE_BYTES = 20 * 1024 * 1024;
const MAX_ALPHA_TEX_LENGTH = 500_000;
const SUPPORTED_SCORE_EXTENSION = /\.(?:gp[3-8]?|gpx|xml|musicxml|mxl)$/i;

type Score = { id: string; tracks: TrackInfo[] };
type CachedScore = Score & { source?: ScoreSource };
type StemJob = {
  promise: Promise<Buffer>;
  listeners: number;
  abort: AbortController;
};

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
  private readonly jobs = new Map<string, StemJob>();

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

  @Get(':id/tracks/:index/audio')
  @Throttle({ default: { ttl: 60_000, limit: 360 } })
  async audio(
    @Param('id') id: string,
    @Param('index') index: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const score = await this.findScore(id);
    const track = Number(index);
    if (
      !/^\d{1,3}$/.test(index) ||
      !score.tracks.some((item) => item.index === track)
    )
      throw new NotFoundException('Track not found in this score.');

    const key = `${id}:${track}`;
    const audio =
      this.stems.get(key) ?? (await this.getStem(key, score, track, response));
    response.setHeader('Cache-Control', 'private, max-age=1800');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(audio, { type: 'audio/mpeg' });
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

  private async loadStem(
    score: CachedScore,
    track: number,
    signal: AbortSignal,
  ) {
    const stored = await this.store?.readStem(score.id, track);
    if (stored) return stored;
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
    const audio = await this.renderer.render(source, track, signal);
    void this.store?.writeStem(score.id, track, audio);
    return audio;
  }

  private async getStem(
    key: string,
    score: CachedScore,
    track: number,
    response: Response,
  ) {
    let job = this.jobs.get(key);
    if (!job || job.abort.signal.aborted) {
      const abort = new AbortController();
      const next: StemJob = {
        abort,
        listeners: 0,
        promise: this.loadStem(score, track, abort.signal)
          .then((audio) => {
            this.stems.set(key, audio, audio.byteLength);
            return audio;
          })
          .finally(() => {
            if (this.jobs.get(key) === next) this.jobs.delete(key);
          }),
      };
      this.jobs.set(key, next);
      job = next;
    }
    const current = job;
    current.listeners++;
    const disconnect = () => {
      current.listeners--;
      if (!current.listeners) current.abort.abort();
    };
    response.once('close', disconnect);
    try {
      return await current.promise;
    } catch (error) {
      if (error instanceof ServiceUnavailableException)
        response.setHeader('Retry-After', '2');
      throw error;
    } finally {
      response.off('close', disconnect);
    }
  }
}
