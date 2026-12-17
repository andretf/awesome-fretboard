# Awesome Fretboard Audio API

NestJS parses scores and generates MIDI with alphaTab. A Node worker pool
renders stereo stems with FluidSynth WebAssembly and encodes them as 22.05 kHz,
96 kbps MP3 with LAME WebAssembly. The server uses
`Realistic_Soundfont_V2_Libre_V1.sf2`, with Sonivox as a fallback for missing
presets. The server reads samples on demand; the browser receives only the
rendered MP3s.

## Run locally

Install Git LFS and run `git lfs pull` from the repository root before starting.
This downloads the 1.5 GB Realistic bank to `api/assets/`. The compressed
archive isn't used at runtime.

```sh
cd api
npm ci
npm run start:dev
```

## Endpoints

- `GET /v1/health` checks API liveness.
- `POST /v1/scores` accepts multipart `score` (Guitar Pro or MusicXML) or
  `alphaTex` text. Returns `id` and track metadata including `durationMs`.
- `GET /v1/scores/:id` returns the cached manifest. IDs are the SHA-256 of
  `file\0` or `alphaTex\0` followed by the source bytes. AlphaTex line
  endings are normalized to LF before hashing.
- `GET /v1/scores/:id/tracks/:index/audio` streams an `audio/mpeg` stem,
  including rests. On a cache miss, the server renders all tracks in one-second
  round-robin slices and streams each track as it is encoded. Concurrent track
  requests share that render; a paused reader does not block other tracks.
  Completed stems are cached. A missing or expired score returns `404`;
  upload it again.
- `GET /v1/scores/:id/audio` streams all stems over one connection, taking
  turns across track indices even for cached stems. Each frame has a two-byte
  track index and four-byte payload length (big-endian), then the MP3 bytes.
  A zero-length frame marks the end of that track. The web player uses this
  endpoint for scores with more than six tracks to avoid the HTTP/1.1
  connection limit. Browsers with MP3 Media Source support can start
  playback once all tracks have buffered an intro. Other browsers receive
  the same stream but wait for the full MP3s before playback. Seeking ahead
  of the buffered audio may have to wait until rendering catches up.

Both audio endpoints preserve the score's pan by default. The web player
requests `?pan=center` to stream centered stems, starts each track at its
imported pan (center when unspecified), and lets you adjust it live under
**Player settings → Track mixer** in **Virtual sounds** mode. Drag the pan
knob up or down, or focus it and use the arrow keys. Live pan
replaces any pan automation in the score; the default API streams retain it.

File uploads are limited to 20 MB and alphaTex to 500,000 characters. Scores
may have at most 500 bars and 256 tracks; rendered audio, including its
release tail, may not exceed 10 minutes. Per-note MIDI 2.0 pitch bends are
not included; standard channel bends are preserved.

Uploads are limited to 12/minute per client IP. Each score and audio GET
route allows 360/minute per IP. Rate limiting (`429`) and a full worker queue
(`503`) include `Retry-After`. Timed-out jobs return `504` and their worker is
replaced. Streaming jobs time out if rendering stops making progress.

## Configuration

| Variable | Default |
| --- | --- |
| `PORT` | `3001` |
| `CORS_ORIGINS` | `http://localhost:3000` (comma-separated) |
| `SF2_SOUNDFONT_PATH` | `api/assets/Realistic_Soundfont_V2_Libre_V1.sf2` (set to an absolute path to use a different bank) |
| `RENDER_WORKERS` | `2` |
| `RENDER_QUEUE_LIMIT` | `16` waiting jobs |
| `RENDER_TIMEOUT_MS` | `45000` without render progress |
| `SCORE_CACHE_BYTES` | `67108864` (64 MiB) |
| `STEM_CACHE_BYTES` | `134217728` (128 MiB) |
| `AUDIO_CACHE_TTL_MS` | `1800000` (30 minutes) |
| `AUDIO_STORE_BUCKET` | unset; S3 bucket for persistent scores and stems (credentials and `AWS_REGION` from the AWS SDK default chain) |
| `AUDIO_STORE_DIR` | unset; local directory for persistent scores and stems, e.g. `.audio-cache` (ignored when `AUDIO_STORE_BUCKET` is set) |
| `HOST` | `0.0.0.0` |
| `TRUST_PROXY` | unset; Express `trust proxy` value, e.g. `loopback` behind a local reverse proxy so rate limits use client IPs |

Run the API as a persistent Node.js service. Each score render keeps one
FluidSynth instance and MP3 encoder per track alive so slices remain continuous;
memory use therefore scales with track count (up to 256). Configure worker
count for available memory and CPU.
Ship the hydrated `assets` directory alongside `dist`. Memory caches are
process-local. With a persistent store, lookups go memory, then store, then
render: uploads skip parsing when the manifest is stored, and stems are
written as each track finishes. Objects live under
`<version>/scores/<id>/`: manifests and sources are shared, while stems are
stored as `tracks/<soundfont filename>/<index>.mp3` (filename URL-encoded).
Centered stems are cached separately under `tracks/<soundfont filename>/center/`.
Bump `CACHE_VERSION` in `src/audio/score-store.ts` when output changes,
including when replacing a bank with another under the same filename. Store
errors are logged and treated as cache misses. The store isn't pruned
automatically. Multiple instances can share a bucket, but concurrent renders
are only de-duplicated within one process.

`js-synthesizer` is BSD-3-Clause; its FluidSynth WebAssembly library is
LGPL-2.1. Preserve applicable package and asset license notices when
distributing the API.
