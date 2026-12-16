import assert from "node:assert/strict";
import test from "node:test";
import { streamStems } from "./score-audio.ts";

test("delivers interleaved MP3 slices before the response ends", async (t) => {
  const firstRound = [
    0,
    0,
    0,
    0,
    0,
    2,
    1,
    2, // Track 0
    0,
    7,
    0,
    0,
    0,
    1,
    3, // Track 7
  ];
  const received: [number, number[]][] = [];
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      stream = controller;
    },
  });
  t.mock.method(globalThis, "fetch", async () => new Response(body));
  const finished = streamStems(
    "/audio",
    [0, 7],
    new AbortController().signal,
    () => {},
    (track, bytes) => {
      received.push([track, [...bytes]]);
      if (received.length === 2) {
        assert.deepEqual(received, [
          [0, [1, 2]],
          [7, [3]],
        ]);
        stream.enqueue(Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 7, 0, 0, 0, 0]));
        stream.close();
      }
    },
  );
  for (const byte of firstRound) stream.enqueue(Uint8Array.of(byte));
  await finished;
  assert.deepEqual(received.slice(2), [
    [0, []],
    [7, []],
  ]);
});

test("rejects a response that ended without the track completion frame", async (t) => {
  const partial = Uint8Array.from([0, 7, 0, 0, 0, 1, 3]);
  t.mock.method(globalThis, "fetch", async () => new Response(partial));
  await assert.rejects(
    streamStems(
      "/audio",
      [7],
      new AbortController().signal,
      () => {},
      () => {},
    ),
    /ended before all tracks finished/,
  );
});
