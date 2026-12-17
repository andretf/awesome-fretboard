import {
  BadRequestException,
  GatewayTimeoutException,
  NotFoundException,
} from '@nestjs/common';
import type { Response } from 'express';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { Test } from '@nestjs/testing';
import { AudioController } from './audio.controller';
import { AudioRenderService } from './audio-render.service';
import { AudioCache } from './audio-cache';
import { DiskObjectStore, SCORE_STORE, ScoreStore } from './score-store';

describe('score stems', () => {
  const inspect = jest
    .fn()
    .mockResolvedValue([{ index: 0, name: 'Guitar', isPercussion: false }]);
  const renderTracks = jest.fn(
    async (
      _source: unknown,
      tracks: number[],
      onChunk: (track: number, chunk: Buffer) => void | Promise<void>,
    ) => {
      for (const track of tracks) await onChunk(track, Buffer.from('audio'));
    },
  );
  const response = () =>
    Object.assign(new EventEmitter(), {
      setHeader: jest.fn(),
    }) as unknown as Response;
  let controller: AudioController;
  const createController = async (store: ScoreStore | null = null) => {
    const module = await Test.createTestingModule({
      controllers: [AudioController],
      providers: [
        { provide: AudioRenderService, useValue: { inspect, renderTracks } },
        { provide: SCORE_STORE, useValue: store },
      ],
    }).compile();
    return module.get(AudioController);
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    controller = await createController();
  });

  it('registers once, shares concurrent renders and serves cached MP3', async () => {
    const { id, tracks } = await controller.upload(
      undefined,
      { alphaTex: '.\r\n:1 0.6' },
      response(),
    );
    expect(await controller.manifest(id, response())).toEqual({ id, tracks });
    expect(
      await controller.upload(undefined, { alphaTex: '.\n:1 0.6' }, response()),
    ).toEqual({ id, tracks });
    expect(inspect).toHaveBeenCalledTimes(1);
    const files = await Promise.all([
      controller.audio(id, '0', response()),
      controller.audio(id, '0', response()),
    ]);
    expect(files.map((file) => file.getHeaders().type)).toEqual([
      'audio/mpeg',
      'audio/mpeg',
    ]);
    const streamed: Buffer[] = [];
    const body = files[0].getStream();
    body.on('data', (chunk: Buffer) => streamed.push(chunk));
    await new Promise<void>((resolve, reject) => {
      body.once('end', resolve);
      body.once('error', reject);
    });
    expect(Buffer.concat(streamed)).toEqual(Buffer.from('audio'));
    await controller.audio(id, '0', response());
    expect(renderTracks).toHaveBeenCalledTimes(1);
  });

  it('streams a second track while the first HTTP reader is paused', async () => {
    inspect.mockResolvedValueOnce([
      { index: 0, name: 'Guitar', isPercussion: false },
      { index: 1, name: 'Bass', isPercussion: false },
    ]);
    const intro = Buffer.from('intro');
    const rest = Buffer.alloc(128 * 1024, 1);
    let resumeRender!: () => void;
    const resume = new Promise<void>((resolve) => {
      resumeRender = resolve;
    });
    renderTracks.mockImplementationOnce(async (_source, _tracks, onChunk) => {
      await onChunk(0, intro);
      await resume;
      await onChunk(0, rest);
      await onChunk(1, Buffer.from('bass'));
    });

    const { id } = await controller.upload(
      undefined,
      { alphaTex: '. :1 0.6' },
      response(),
    );
    const first = (await controller.audio(id, '0', response())).getStream();
    const second = controller.audio(id, '1', response());
    resumeRender();
    try {
      const ready = jest.fn();
      void second.then(ready);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(ready).toHaveBeenCalledTimes(1);
      expect(await buffer((await second).getStream())).toEqual(
        Buffer.from('bass'),
      );
      expect(await buffer(first)).toEqual(Buffer.concat([intro, rest]));
    } finally {
      first.destroy();
    }
  });

  it('shares centered renders between endpoints without mixing the score and center caches', async () => {
    const { id } = await controller.upload(
      undefined,
      { alphaTex: '. :1 0.6' },
      response(),
    );
    renderTracks
      .mockImplementationOnce(async (_source, _tracks, onChunk) => {
        await onChunk(0, Buffer.from('center'));
      })
      .mockImplementationOnce(async (_source, _tracks, onChunk) => {
        await onChunk(0, Buffer.from('score'));
      });

    const batch = await controller.audioBatch(id, response(), 'center');
    const centered = await controller.audio(id, '0', response(), 'center');
    const original = await controller.audio(id, '0', response());
    expect(await buffer(centered.getStream())).toEqual(Buffer.from('center'));
    expect((await buffer(batch.getStream())).subarray(6, 12)).toEqual(
      Buffer.from('center'),
    );
    expect(await buffer(original.getStream())).toEqual(Buffer.from('score'));
    await expect(
      controller.audio(id, '0', response(), 'invalid'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(renderTracks).toHaveBeenCalledTimes(2);
    for (const [index, pan] of ['center', 'score'].entries()) {
      expect(renderTracks).toHaveBeenNthCalledWith(
        index + 1,
        { alphaTex: '. :1 0.6' },
        [0],
        expect.any(Function),
        expect.any(Function),
        pan,
      );
    }
  });

  it('streams every track in the first round and reuses the cached stems', async () => {
    const tracks = Array.from({ length: 8 }, (_, index) => ({
      index,
      name: `Track ${index}`,
      isPercussion: false,
    }));
    inspect.mockResolvedValueOnce(tracks);
    let finish!: () => void;
    const remaining = new Promise<void>((resolve) => {
      finish = resolve;
    });
    renderTracks.mockImplementationOnce(async (_source, indices, onChunk) => {
      for (const index of indices) await onChunk(index, Buffer.from([index]));
      await remaining;
      for (const index of indices)
        await onChunk(index, Buffer.from([index + 8]));
    });
    const { id } = await controller.upload(
      undefined,
      { alphaTex: '. :1 0.6' },
      response(),
    );
    const stream = (await controller.audioBatch(id, response())).getStream();
    const chunks: Buffer[] = [];
    try {
      const firstRound = new Promise<void>((resolve, reject) => {
        let received = 0;
        stream.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
          received += chunk.length;
          if (received >= 7 * tracks.length) resolve();
        });
        stream.once('error', reject);
      });
      await firstRound;
      const intro = Buffer.concat(chunks);
      expect(intro).toHaveLength(7 * tracks.length);
      for (const { index } of tracks) {
        const offset = index * 7;
        expect(intro.readUInt16BE(offset)).toBe(index);
        expect(intro.readUInt32BE(offset + 2)).toBe(1);
        expect(intro[offset + 6]).toBe(index);
      }

      const ended = new Promise<void>((resolve, reject) => {
        stream.once('end', resolve);
        stream.once('error', reject);
      });
      finish();
      await ended;
      const restored = await buffer(
        (await controller.audioBatch(id, response())).getStream(),
      );
      let offset = 0;
      for (const { index } of tracks) {
        expect(restored.readUInt16BE(offset)).toBe(index);
        expect(restored.readUInt32BE(offset + 2)).toBe(2);
        expect(restored.subarray(offset + 6, offset + 8)).toEqual(
          Buffer.from([index, index + 8]),
        );
        offset += 8;
      }
      for (const { index } of tracks) {
        expect(restored.readUInt16BE(offset)).toBe(index);
        expect(restored.readUInt32BE(offset + 2)).toBe(0);
        offset += 6;
      }
      expect(restored).toHaveLength(offset);
      expect(renderTracks).toHaveBeenCalledTimes(1);
    } finally {
      finish();
      stream.destroy();
    }
  });

  it.each([false, true])(
    'does not hide a render timeout (stream started: %s)',
    async (hasChunk) => {
      const timeout = new GatewayTimeoutException('Audio rendering timed out.');
      let failRender!: (error: Error) => void;
      const failure = new Promise<never>((_, reject) => {
        failRender = reject;
      });
      renderTracks.mockImplementationOnce(async (_source, _tracks, onChunk) => {
        if (hasChunk) await onChunk(0, Buffer.from('intro'));
        return failure;
      });
      const { id } = await controller.upload(
        undefined,
        { alphaTex: '. :1 0.6' },
        response(),
      );
      const file = controller.audio(id, '0', response());
      if (hasChunk) {
        const stream = (await file).getStream();
        await new Promise<void>((resolve) =>
          stream.once('data', () => resolve()),
        );
        const error = new Promise((resolve) => stream.once('error', resolve));
        failRender(timeout);
        await expect(error).resolves.toBe(timeout);
      } else {
        const error = expect(file).rejects.toBe(timeout);
        await new Promise<void>((resolve) => setImmediate(resolve));
        failRender(timeout);
        await error;
      }
    },
  );

  it('rejects a missing source and returns 404 for expired scores or unknown tracks', async () => {
    await expect(
      controller.upload(undefined, {}, response()),
    ).rejects.toBeInstanceOf(BadRequestException);
    const { id } = await controller.upload(
      undefined,
      { alphaTex: '. :1 0.6' },
      response(),
    );
    await expect(controller.audio(id, '1', response())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      controller.manifest('0'.repeat(64), response()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(renderTracks).not.toHaveBeenCalled();
  });

  it('serves persisted scores and stems after a restart', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'audio-store-'));
    try {
      const store = (bank = 'realistic.sf2') =>
        new ScoreStore(new DiskObjectStore(directory), bank);
      const first = await createController(store());
      const { id, tracks } = await first.upload(
        undefined,
        { alphaTex: '. :1 0.6' },
        response(),
      );

      const lazy = await createController(store());
      expect(await lazy.manifest(id, response())).toEqual({ id, tracks });
      await lazy.audio(id, '0', response());
      expect(renderTracks).toHaveBeenCalledWith(
        { alphaTex: '. :1 0.6' },
        [0],
        expect.any(Function),
        expect.any(Function),
        'score',
      );
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await store().readStem(id, 0)) break;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      expect(await store().readStem(id, 0)).toEqual(Buffer.from('audio'));
      expect(await store('musescore.sf3').readStem(id, 0)).toBeUndefined();
      expect(await store('musescore.sf3').readTracks(id)).toEqual(tracks);

      const restarted = await createController(store());
      await restarted.audio(id, '0', response());
      expect(
        await restarted.upload(undefined, { alphaTex: '. :1 0.6' }, response()),
      ).toEqual({ id, tracks });
      expect(inspect).toHaveBeenCalledTimes(1);
      expect(renderTracks).toHaveBeenCalledTimes(1);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

test('cache evicts the least recently used entry and expires retained entries', () => {
  jest.useFakeTimers();
  try {
    const cache = new AudioCache<string>(2, 100);
    cache.set('a', 'A', 1);
    cache.set('b', 'B', 1);
    expect(cache.get('a')).toBe('A');
    cache.set('c', 'C', 1);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe('A');
    jest.advanceTimersByTime(100);
    expect(cache.get('c')).toBeUndefined();
    expect(cache.get('a')).toBeUndefined();
  } finally {
    jest.useRealTimers();
  }
});
