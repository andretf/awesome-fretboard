# Awesome Fretboard

A guitar practice room built with Next.js, TypeScript, alphaTab, React Three
Fiber, Three.js, and a NestJS audio-rendering API.

## Run

Requires Node.js 22.18+, npm, and Git LFS. Install Git LFS before cloning, or
run `git lfs pull` after installing it to download the API soundfont.

Install Caddy and start the API and Next.js in separate terminals:

```sh
cd api
npm ci
npm run start:dev
```

```sh
cd web
npm ci
npm run dev
```

In a third terminal, start the HTTPS proxy:

```sh
caddy run --config deploy/Caddyfile.local
```

While Caddy is running, trust its local development certificate once from
another terminal:

```sh
caddy trust
```

Open https://localhost:8443. The web app uses same-origin `/v1` on HTTPS,
and Caddy proxies those requests to the API. Browsers negotiate HTTP/2 with
Caddy, which proxies to the Node API over HTTP/1.1.

`predev` and `prebuild` copy alphaTab's
runtime, worker, fonts, soundfont, and licenses into the ignored
`web/public/alphatab` directory; the API keeps the larger guitar bank
server-side. The API listens directly on http://localhost:3001. For **Virtual sounds**, it uses
`api/assets/Realistic_Soundfont_V2_Libre_V1.sf2` by default. Set
`SF2_SOUNDFONT_PATH` to override this with an absolute path. Set
`CORS_ORIGINS` to a comma-separated list of allowed web-app origins when
deploying. Set `NEXT_PUBLIC_AUDIO_API_URL` before starting or building the web
app to override its API base URL. Without an override, HTTPS uses `/v1` and
direct HTTP development at http://localhost:3000 uses
`http://localhost:3001/v1`.

Virtual sounds uploads a score when it isn't already cached and streams one
MP3 per track. Scores with more than six tracks share a connection so every
track can buffer together. The API keeps scores and stems in bounded,
temporary memory caches. Set `AUDIO_STORE_DIR=.audio-cache` (development) or
`AUDIO_STORE_BUCKET` (production) to also persist them so they survive
restarts. See the [API documentation](./api/README.md) for limits and
configuration.

## Practice

- The original demo study loads automatically.
- Open **Player settings** with the gear button to configure the instrument
  body and staff, sound, track mixer, and fretboard display. Click outside to
  close the menu.
- Import or drop a Guitar Pro (`.gp`, `.gp3`-`.gp8`, `.gpx`) or MusicXML
  (`.xml`, `.musicxml`, compressed `.mxl`) score, up to 20 MB. Virtual audio
  is rendered by the API on demand.
- Select a pitched instrument track (and staff for multi-staff instruments).
  The selected instrument controls the notation and fretboard; percussion-only
  scores are not supported.
- Switch between **Virtual sounds** (server-rendered SoundFont) and **MIDI**
  (browser synthesizer). All tracks, including percussion, play by default.
  Use the master volume to adjust the overall output without interrupting
  playback. Use the track mixer to adjust each track's imported volume and the speaker
  and headphones buttons to mute or solo
  tracks. Multiple soloed tracks play together; mute takes precedence. Virtual
  mixing happens in the browser without a server request or playback
  interruption. Switching modes pauses at the current playhead. Only MIDI
  mode downloads the browser soundfont. In MIDI mode, tracks sharing a
  channel can affect each other's volume and mute state.
- Play/pause with the button or Space outside form controls. Seek using the
  timeline or by clicking the rendered score. Use the speed button and slider
  to change playback speed from 25% to 150% in 5% increments.
- The seconds-based timeline highlights sections where the selected instrument
  has notes; dark gaps are rests. Use the vertical pins above it to jump to the
  start of a bar with notes. Repeated bars have separate shortcuts for each pass,
  and times follow tempo and playback-speed changes.
- The 3D Player POV is selected by default. Switch between it and the 2D
  fretboard using the **2D / 3D** control without interrupting playback.
- Choose **Current notes** to see only the notes at the playhead, or **Note + next notes**
  (the default) to preview half a bar ahead, based on the current time signature.
  The preview crosses barlines and follows repeats. Slowing playback gives you
  more time to read the same cues. Upcoming markers fade in and grow as their
  notes approach. Active fretted notes
  illuminate their fret spaces only on the strings being played. Open strings
  have no fret space to illuminate. Each note's glow fades gradually over its
  playback duration, restarting on the next strike; its label stays readable.
  Dead notes show **X** instead of a fret number or note name. Palm-muted notes
  keep their label with a small amber **PM** badge underneath, in both views
  and on upcoming markers.
  The horizontally scrolling score follows the current bar. Slide markers move between
  their authored positions, or approach from a few frets away for slide-ins.
  In 3D, fretted strings dip
  gradually from the nut toward the pressed position, then rise smoothly back
  to the bridge. Hollow markers indicate strings played open or against the capo.
- Smaller active markers sit at string height and follow the string's bend.
  Choose **Fret numbers** or **Note names** in either view. Note names follow
  the score's current key signature and authored accidentals, including key
  changes; without tonal context, chromatic notes default to sharps.
- Use the fretboard's edge dots as position guides, with double dots at octave frets. The 3D classical guitar remains unmarked.
  Player POV looks across the bass-string edge at a shallow downward angle, with
  the nut on the left and the body end closer on the right, like a seated player.
  Use Whole instrument to see the headstock, neck, and body together, including
  the distinct cutaways, inline tuners, and rounded pickup ends on the electric
  guitar and bass.
  Sound holes, decorative rings, and banjo rims use finely segmented meshes
  to stay smooth when zoomed in.
  Drag to orbit, scroll/pinch to zoom, or right-drag to pan. Use Player POV or
  Overhead for a closer look; Reset camera restores the default view.
  Your last camera position is saved in
  `localStorage` and restored next time. WebGL is required for 3D, not for 2D.

## Music behavior and limits

Both visualizations use alphaTab's playback clock to show the active notes
through tempo changes, repeats, seeks, and speed changes. A bend moves only its
string and marker toward the bass side of the neck, or toward the treble side
if a lower string is also playing. It follows the authored curve without
changing frets. Picked strings visibly vibrate, with a tighter, faster motion on
the three treble strings. Legato notes do not restart the vibration. The display
does not show exact hand positions. alphaTab generates MIDI and the API renders
it with FluidSynth.
Standard channel pitch bends are preserved; per-note MIDI 2.0 bends are not
included in the FluidSynth render.

Authored string/fret positions and capo are preserved. For pitch-only MusicXML,
the app suggests positions using a bounded chord search, with one note per string
and a preference for nearby frets. This is a practice aid, not an optimal
fingering engine. Missing tuning falls back to standard six-string guitar tuning
with a visible notice. Unplaceable pitches are counted and reported; they still
play. Both views show 24 frets by default on acoustic, classical, electric, and
bass guitars. Inferred positions use up to 24 frets; explicit positions extend
the view when necessary. Non-guitar pitched tracks can be interpreted on a
guitar, but some pitches/chords will not fit.

Virtual sounds sends imported scores to the configured API. Cached score bytes
and stems expire after 30 minutes by default and can be evicted earlier under
load. The browser may cache stem responses. Import only files you have rights
to use.

## Verify

Use Tailwind utilities in component `className` props for local styling. Keep
shared theme and animation definitions, global defaults, and browser- or
library-specific selectors in `globals.css`.

The web app uses Prettier for formatting and Next.js ESLint rules for React and
TypeScript. Run `npm run format` in `web` to format the source, or
`npm run format:check` to check it. Prettier's 80-column width is a target;
long strings and other unbreakable content can exceed it. Existing source files
outside the player have not yet been reformatted, so the check will report them
until `npm run format` is run.

```sh
cd web
npm test
npm run lint
npm run typecheck
npm run build
npm start
```

In a separate terminal, from the repository root:

```sh
cd api
npm run build
npm test
npm run lint
```

Tests cover fingering, tuning/capo, conflicting chords, out-of-range pitches,
MusicXML parsing, and Guitar Pro export/import round trips.

## Deploy

The web app is a static export (`web/out`); the API is a persistent Node.js
service. [`deploy/`](./deploy) runs both on one Ubuntu 24.04 server (for
example, a Lightsail 2 GB instance) behind Caddy, which serves the site over
HTTPS and proxies `/v1` to the API. Rendered audio is persisted to an S3
bucket attached to the instance.

1. Create the instance and a bucket in the same region, attach a static IP,
   open ports 80 and 443, and give the instance access to the bucket.
2. Point the domain's DNS record at the static IP. Caddy obtains its
   certificate over HTTP; behind Cloudflare's proxy, use the Full (strict) SSL
   mode. The Caddyfile trusts Cloudflare's IP ranges for client IPs.
3. Copy `deploy/` to the server and run it once:
   `sudo SITE_DOMAIN=<domain> AUDIO_STORE_BUCKET=<bucket> bash deploy/setup-server.sh`.
   Settings live in `/etc/awesome-fretboard/api.env`.
4. From your machine, build and ship:
   `DEPLOY_HOST=ubuntu@<ip> SITE_DOMAIN=<domain> deploy/deploy.sh`.
   The deploy script ships the hydrated Realistic `.sf2` from Git LFS, not the
   compressed archive.

[`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml) runs the API
and web checks on pull requests and pushes, and runs `deploy/deploy.sh` after
they pass on `main`. It uses the `production` environment: secrets
`DEPLOY_SSH_KEY` (a dedicated private key authorized on the server) and
`DEPLOY_KNOWN_HOSTS` (`ssh-keyscan <ip>` output), and variables `DEPLOY_HOST`
and `SITE_DOMAIN`. Git LFS objects are cached between runs.

## Third-party licenses

alphaTab is MPL-2.0; Three.js and the React Three packages have their respective
open-source licenses. `js-synthesizer` is BSD-3-Clause and its bundled
FluidSynth WebAssembly library is LGPL-2.1; retain the license notices supplied
with the package when distributing the API. The copied alphaTab directory
includes its license and the separate font and soundfont notices.
Retain the applicable SoundFont and LAME license notices when distributing
the API or its SoundFonts.
