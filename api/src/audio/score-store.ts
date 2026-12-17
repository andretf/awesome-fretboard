import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import type { ScoreSource, StemPan, TrackInfo } from './audio-job';
import { getSoundfontPath } from './soundfont-path';

// Bump when parsing, rendering, soundfonts, or MP3 settings change stored output.
export const CACHE_VERSION = 'v2';
export const SCORE_STORE = Symbol('SCORE_STORE');

export interface ObjectStore {
  readonly description: string;
  read(key: string): Promise<Buffer | undefined>;
  write(key: string, body: Uint8Array, contentType: string): Promise<void>;
}

export class DiskObjectStore implements ObjectStore {
  readonly description: string;

  constructor(private readonly root: string) {
    this.description = `directory ${root}`;
  }

  async read(key: string) {
    try {
      return await readFile(join(this.root, key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
  }

  async write(key: string, body: Uint8Array) {
    const path = join(this.root, key);
    const temporary = `${path}.${randomUUID()}.tmp`;
    await mkdir(dirname(path), { recursive: true });
    try {
      await writeFile(temporary, body);
      await rename(temporary, path);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }
}

export class S3ObjectStore implements ObjectStore {
  readonly description: string;

  constructor(
    private readonly bucket: string,
    private readonly client = new S3Client({}),
  ) {
    this.description = `bucket ${bucket}`;
  }

  async read(key: string) {
    try {
      const response = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return response.Body
        ? Buffer.from(await response.Body.transformToByteArray())
        : undefined;
    } catch (error) {
      if (
        error instanceof S3ServiceException &&
        error.$metadata.httpStatusCode === 404
      )
        return;
      throw error;
    }
  }

  async write(key: string, body: Uint8Array, contentType: string) {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }
}

type Manifest = { kind: 'file' | 'alphaTex'; tracks: TrackInfo[] };

/** Persists score sources, manifests, and stems; failures degrade to cache misses. */
export class ScoreStore {
  private readonly logger = new Logger(ScoreStore.name);
  private readonly soundfont: string;

  constructor(
    private readonly objects: ObjectStore,
    soundfontPath = getSoundfontPath(),
  ) {
    this.soundfont = encodeURIComponent(basename(soundfontPath));
  }

  async readTracks(id: string) {
    return (await this.readManifest(id))?.tracks;
  }

  async readSource(id: string): Promise<ScoreSource | undefined> {
    const manifest = await this.readManifest(id);
    const bytes = manifest && (await this.read(this.key(id, 'source')));
    if (!bytes) return;
    return manifest.kind === 'file'
      ? { scoreBytes: bytes }
      : { alphaTex: bytes.toString('utf8') };
  }

  async writeScore(id: string, source: ScoreSource, tracks: TrackInfo[]) {
    const manifest: Manifest = {
      kind: 'scoreBytes' in source ? 'file' : 'alphaTex',
      tracks,
    };
    const bytes =
      'scoreBytes' in source
        ? source.scoreBytes
        : Buffer.from(source.alphaTex, 'utf8');
    // The manifest marks the score complete, so write it after its source.
    if (
      await this.write(
        this.key(id, 'source'),
        bytes,
        'application/octet-stream',
      )
    )
      await this.write(
        this.key(id, 'manifest.json'),
        Buffer.from(JSON.stringify(manifest)),
        'application/json',
      );
  }

  readStem(id: string, track: number, pan: StemPan = 'score') {
    return this.read(this.stemKey(id, track, pan));
  }

  async writeStem(id: string, track: number, audio: Buffer, pan: StemPan) {
    await this.write(this.stemKey(id, track, pan), audio, 'audio/mpeg');
  }

  private stemKey(id: string, track: number, pan: StemPan) {
    const variant = pan === 'center' ? 'center/' : '';
    return this.key(id, `tracks/${this.soundfont}/${variant}${track}.mp3`);
  }

  private key(id: string, name: string) {
    return `${CACHE_VERSION}/scores/${id}/${name}`;
  }

  private async readManifest(id: string): Promise<Manifest | undefined> {
    const bytes = await this.read(this.key(id, 'manifest.json'));
    if (!bytes) return;
    try {
      const manifest = JSON.parse(bytes.toString('utf8')) as Manifest;
      if (Array.isArray(manifest.tracks)) return manifest;
    } catch {
      // Treated as a miss below.
    }
    this.logger.warn(`Ignoring an invalid stored manifest for ${id}.`);
  }

  private async read(key: string) {
    try {
      return await this.objects.read(key);
    } catch (error) {
      this.logger.error(`Could not read ${key}.`, error);
    }
  }

  private async write(key: string, body: Uint8Array, contentType: string) {
    try {
      await this.objects.write(key, body, contentType);
      return true;
    } catch (error) {
      this.logger.error(`Could not write ${key}.`, error);
      return false;
    }
  }
}

export function createScoreStore(): ScoreStore | null {
  const bucket = process.env.AUDIO_STORE_BUCKET?.trim();
  const directory = process.env.AUDIO_STORE_DIR?.trim();
  const objects = bucket
    ? new S3ObjectStore(bucket)
    : directory
      ? new DiskObjectStore(resolve(directory))
      : undefined;
  const logger = new Logger(ScoreStore.name);
  if (!objects) {
    logger.log('Audio persistence is disabled; using memory caches only.');
    return null;
  }
  logger.log(`Persisting scores and audio to ${objects.description}.`);
  return new ScoreStore(objects);
}
