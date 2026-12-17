import {
  GatewayTimeoutException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EventEmitter } from 'node:events';
import { AudioRenderService } from './audio-render.service';

class TestWorker extends EventEmitter {
  static workers: TestWorker[] = [];
  readonly postMessage = jest.fn();
  readonly terminate = jest.fn().mockResolvedValue(0);

  constructor() {
    super();
    TestWorker.workers.push(this);
  }
}

jest.mock('node:worker_threads', () => ({
  Worker: jest.fn().mockImplementation(() => new TestWorker()),
}));

test('bounds the FIFO, drops disconnected queued jobs, and replaces a timed-out worker', async () => {
  jest.useFakeTimers();
  const env = jest.replaceProperty(process, 'env', {
    ...process.env,
    RENDER_WORKERS: '1',
    RENDER_QUEUE_LIMIT: '2',
    RENDER_TIMEOUT_MS: '100',
  });
  const logger = jest
    .spyOn(Logger.prototype, 'error')
    .mockImplementation(() => {});
  const renderer = new AudioRenderService();
  try {
    const active = renderer.inspect({ alphaTex: 'active' });
    const timedOut = expect(active).rejects.toBeInstanceOf(
      GatewayTimeoutException,
    );
    const controller = new AbortController();
    const disconnected = renderer.inspect(
      { alphaTex: 'leave' },
      controller.signal,
    );
    const cancelled = expect(disconnected).rejects.toThrow('cancelled');
    const next = renderer.inspect({ alphaTex: 'next' });
    await expect(
      renderer.inspect({ alphaTex: 'overflow' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    controller.abort();
    await cancelled;
    expect(TestWorker.workers).toHaveLength(1);
    expect(TestWorker.workers[0].postMessage).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(100);
    await timedOut;
    expect(TestWorker.workers[0].terminate).toHaveBeenCalledTimes(1);
    expect(TestWorker.workers).toHaveLength(2);
    expect(TestWorker.workers[1].postMessage).toHaveBeenCalledWith({
      kind: 'inspect',
      alphaTex: 'next',
    });
    TestWorker.workers[1].emit('message', { tracks: [] });
    await expect(next).resolves.toEqual([]);
  } finally {
    await renderer.onModuleDestroy();
    logger.mockRestore();
    env.restore();
    jest.useRealTimers();
  }
});

test('forwards incremental track chunks and holds the worker until the batch ends', async () => {
  const renderer = new AudioRenderService();
  const onChunk = jest.fn();
  const onTrackDone = jest.fn();
  try {
    const finished = renderer.renderTracks(
      { alphaTex: 'batch' },
      [0, 1],
      onChunk,
      onTrackDone,
      'center',
    );
    const worker = TestWorker.workers.at(-1)!;
    expect(worker.postMessage).toHaveBeenCalledWith({
      kind: 'renderBatch',
      alphaTex: 'batch',
      tracks: [0, 1],
      pan: 'center',
    });

    const bytes = Uint8Array.from([1, 2, 3]);
    worker.emit('message', { track: 1, chunk: bytes.buffer });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(onChunk).toHaveBeenCalledWith(1, Buffer.from(bytes));
    expect(worker.postMessage).toHaveBeenLastCalledWith({
      kind: 'continue',
    });

    worker.emit('message', { trackDone: 1 });
    expect(onTrackDone).toHaveBeenCalledWith(1);
    worker.emit('message', { done: true });
    await expect(finished).resolves.toBeUndefined();
  } finally {
    await renderer.onModuleDestroy();
  }
});
