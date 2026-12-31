import assert from "node:assert/strict";
import test from "node:test";
import { getStemSources, streamStems } from "./score-audio.ts";

test("uses the same-origin audio proxy on HTTPS unless an API URL is set", async (t) => {
  const originalUrl = process.env.NEXT_PUBLIC_AUDIO_API_URL;
  const originalLocation = Object.getOwnPropertyDescriptor(
    globalThis,
    "location",
  );
  t.after(() => {
    if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_AUDIO_API_URL;
    else process.env.NEXT_PUBLIC_AUDIO_API_URL = originalUrl;
    if (originalLocation)
      Object.defineProperty(globalThis, "location", originalLocation);
    else Reflect.deleteProperty(globalThis, "location");
  });
  delete process.env.NEXT_PUBLIC_AUDIO_API_URL;
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: new URL("https://localhost:8443/"),
  });
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async () =>
      Response.json({ id: "demo", tracks: [{ index: 0, durationMs: 1200 }] }),
  );
  const source = { kind: "alphaTex", text: ". :1 0.6" } as const;
  const signal = new AbortController().signal;
  const proxied = await getStemSources(source, signal, () => {});

  assert.match(String(fetch.mock.calls[0]?.arguments.at(0)), /^\/v1\/scores\//);
  assert.equal(
    proxied.tracks.get(0)?.url,
    "/v1/scores/demo/tracks/0/audio?pan=center",
  );

  process.env.NEXT_PUBLIC_AUDIO_API_URL = "https://audio.example/v1";
  const overridden = await getStemSources(source, signal, () => {});
  assert.equal(
    overridden.batchUrl,
    "https://audio.example/v1/scores/demo/audio?pan=center",
  );
});

test("requests centered MP3s for individual tracks and batches", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      id: "panned-score",
      tracks: [{ index: 2, durationMs: 1200 }],
    }),
  );
  const { batchUrl, tracks } = await getStemSources(
    { kind: "alphaTex", text: ". :1 0.6" },
    new AbortController().signal,
    () => {},
  );
  assert.match(batchUrl, /\/panned-score\/audio\?pan=center$/);
  assert.match(tracks.get(2)!.url, /\/panned-score\/tracks\/2\/audio\?pan=center$/);
});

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
