# Awesome Fretboard Audio API

NestJS parses scores and generates MIDI with alphaTab. A Node worker pool
renders stereo stems with FluidSynth WebAssembly and encodes them as 22.05 kHz,
96 kbps MP3 with LAME WebAssembly. The server loads the MuseScore General Lite
bank with Sonivox as a fallback for missing presets. Neither server bank is
sent to the browser.

## Run locally

Install Git LFS and run `git lfs pull` from the repository root before starting.

```sh
cd api
npm ci
npm run start:dev
```

## Endpoints

- `GET /v1/health` checks API liveness.
- `POST /v1/scores` accepts multipart `score` (Guitar Pro or MusicXML) or
  `alphaTex` text. Returns `{ id, tracks: [{ index, name, isPercussion }] }`.
- `GET /v1/scores/:id` returns the cached manifest. IDs are the SHA-256 of
  `file\0` or `alphaTex\0` followed by the source bytes. AlphaTex line
  endings are normalized to LF before hashing.
- `GET /v1/scores/:id/tracks/:index/audio` returns a full-length `audio/mpeg`
  stem, including rests. A missing or expired score returns `404`; upload it
  again. Concurrent requests for the same stem share one render.

File uploads are limited to 20 MB and alphaTex to 500,000 characters. Scores
may have at most 500 bars and 256 tracks; rendered audio, including its
release tail, may not exceed 10 minutes. Per-note MIDI 2.0 pitch bends are
not included; standard channel bends are preserved.

Uploads are limited to 12/minute per client IP. Each score and stem GET
route allows 360/minute per IP. Rate limiting (`429`) and a full worker queue
(`503`) include `Retry-After`. Timed-out jobs return `504` and their worker is
replaced. Disconnected clients release queued work if no other client is waiting.

## Configuration

| Variable | Default |
| --- | --- |
| `PORT` | `3001` |
| `CORS_ORIGINS` | `http://localhost:3000` (comma-separated) |
| `SF2_SOUNDFONT_PATH` | `api/assets/MuseScore_General_Lite.sf3.wasm` (resolved relative to the API) |
| `RENDER_WORKERS` | `2` |
| `RENDER_QUEUE_LIMIT` | `16` waiting jobs |
| `RENDER_TIMEOUT_MS` | `45000` per running job |
| `SCORE_CACHE_BYTES` | `67108864` (64 MiB) |
| `STEM_CACHE_BYTES` | `134217728` (128 MiB) |
| `AUDIO_CACHE_TTL_MS` | `1800000` (30 minutes) |
| `AUDIO_STORE_BUCKET` | unset; S3 bucket for persistent scores and stems (credentials and `AWS_REGION` from the AWS SDK default chain) |
| `AUDIO_STORE_DIR` | unset; local directory for persistent scores and stems, e.g. `.audio-cache` (ignored when `AUDIO_STORE_BUCKET` is set) |
| `HOST` | `0.0.0.0` |
| `TRUST_PROXY` | unset; Express `trust proxy` value, e.g. `loopback` behind a local reverse proxy so rate limits use client IPs |

Run the API as a persistent Node.js service. Each worker loads its own
soundfonts on first render; configure worker count for available memory and CPU.
Ship the hydrated `assets` directory alongside `dist`. Memory caches are
process-local. With a persistent store, lookups go memory, then store, then
render: uploads skip parsing when the manifest is stored, and stems are
written after rendering. Objects live under
`<version>/scores/<id>/{manifest.json,source,tracks/<index>.mp3}`; bump
`CACHE_VERSION` in `src/audio/score-store.ts` when output changes. Store
errors are logged and treated as cache misses. The store isn't pruned
automatically. Multiple instances can share a bucket, but concurrent renders
are only de-duplicated within one process.

`js-synthesizer` is BSD-3-Clause; its FluidSynth WebAssembly library is
LGPL-2.1. Preserve applicable package and asset license notices when
distributing the API.
