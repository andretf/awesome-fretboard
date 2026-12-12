import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import { AudioController } from './audio.controller';
import { AudioRenderService } from './audio-render.service';
import { AudioCache } from './audio-cache';
import { DiskObjectStore, SCORE_STORE, ScoreStore } from './score-store';

describe('score stems', () => {
  const inspect = jest
    .fn()
    .mockResolvedValue([{ index: 0, name: 'Guitar', isPercussion: false }]);
  const render = jest.fn().mockResolvedValue(Buffer.from('audio'));
  const response = () =>
    Object.assign(new EventEmitter(), {
      setHeader: jest.fn(),
    }) as unknown as Response;
  let controller: AudioController;
  const createController = async (store: ScoreStore | null = null) => {
    const module = await Test.createTestingModule({
      controllers: [AudioController],
      providers: [
        { provide: AudioRenderService, useValue: { inspect, render } },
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
    await controller.audio(id, '0', response());
    expect(render).toHaveBeenCalledTimes(1);
  });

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
    expect(render).not.toHaveBeenCalled();
  });

  it('serves persisted scores and stems after a restart', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'audio-store-'));
    try {
      const store = () => new ScoreStore(new DiskObjectStore(directory));
      const first = await createController(store());
      const { id, tracks } = await first.upload(
        undefined,
        { alphaTex: '. :1 0.6' },
        response(),
      );

      const lazy = await createController(store());
      expect(await lazy.manifest(id, response())).toEqual({ id, tracks });
      await lazy.audio(id, '0', response());
      expect(render).toHaveBeenCalledWith(
        { alphaTex: '. :1 0.6' },
        0,
        expect.any(AbortSignal),
      );
      const stem = join(directory, 'v1', 'scores', id, 'tracks', '0.mp3');
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await stat(stem).catch(() => undefined)) break;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }

      const restarted = await createController(store());
      await restarted.audio(id, '0', response());
      expect(
        await restarted.upload(undefined, { alphaTex: '. :1 0.6' }, response()),
      ).toEqual({ id, tracks });
      expect(inspect).toHaveBeenCalledTimes(1);
      expect(render).toHaveBeenCalledTimes(1);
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
