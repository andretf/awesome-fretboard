export type ScoreSource =
  { kind: "file"; file: File } | { kind: "alphaTex"; text: string };

type Manifest = {
  id: string;
  tracks: { index: number; durationMs: number }[];
};

async function fetchWithRetry(
  url: string,
  options: RequestInit & { signal: AbortSignal },
) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, options);
    if (![429, 503].includes(response.status) || attempt === 4) return response;
    const retryAfter = Number(response.headers.get("Retry-After") ?? 2);
    const delay = Number.isFinite(retryAfter)
      ? Math.max(1, Math.min(60, retryAfter))
      : 2;
    await response.body?.cancel();
    await new Promise<void>((resolve, reject) => {
      const { signal } = options;
      const abort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", abort);
        resolve();
      }, delay * 1000);
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
    });
  }
}

async function upload(
  scoresUrl: string,
  source: ScoreSource,
  signal: AbortSignal,
): Promise<Manifest> {
  const form = new FormData();
  if (source.kind === "file") form.append("score", source.file);
  else form.append("alphaTex", source.text);
  const response = await fetchWithRetry(scoresUrl, {
    method: "POST",
    body: form,
    signal,
  });
  if (!response.ok)
    throw new Error(
      `Score upload failed: ${response.status} ${await response.text()}`,
    );
  return response.json();
}

async function findScore(
  scoresUrl: string,
  source: ScoreSource,
  signal: AbortSignal,
): Promise<Manifest> {
  if (globalThis.crypto?.subtle) {
    const encoder = new TextEncoder();
    const prefix = encoder.encode(`${source.kind}\0`);
    const raw =
      source.kind === "file"
        ? new Uint8Array(await source.file.arrayBuffer())
        : encoder.encode(source.text.replace(/\r\n?/g, "\n"));
    const data = new Uint8Array(prefix.length + raw.length);
    data.set(prefix);
    data.set(raw, prefix.length);
    const hash = await crypto.subtle.digest("SHA-256", data);
    const id = Array.from(new Uint8Array(hash), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    const response = await fetchWithRetry(`${scoresUrl}/${id}`, { signal });
    if (response.ok) return response.json();
    if (response.status !== 404)
      throw new Error(`Score lookup failed: ${response.status}`);
  }
  return upload(scoresUrl, source, signal);
}

export async function getStemSources(
  source: ScoreSource,
  signal: AbortSignal,
  progress: (loaded: number, total: number) => void,
) {
  const apiUrl =
    process.env.NEXT_PUBLIC_AUDIO_API_URL ??
    (globalThis.location?.protocol === "https:"
      ? "/v1"
      : "http://localhost:3001/v1");
  const scoresUrl =
    apiUrl.replace(/\/(?:audio\/render|scores)\/?$/, "").replace(/\/$/, "") +
    "/scores";
  const score = await findScore(scoresUrl, source, signal);
  signal.throwIfAborted();
  progress(0, score.tracks.length);
  const scoreUrl = `${scoresUrl}/${score.id}`;
  return {
    batchUrl: `${scoreUrl}/audio?pan=center`,
    tracks: new Map(
      score.tracks.map(({ index, durationMs }) => [
        index,
        { url: `${scoreUrl}/tracks/${index}/audio?pan=center`, durationMs },
      ]),
    ),
  };
}

export async function streamStems(
  url: string,
  tracks: Iterable<number>,
  signal: AbortSignal,
  onActivity: () => void,
  onSlice: (
    track: number,
    bytes: Uint8Array<ArrayBuffer>,
  ) => void | Promise<void>,
) {
  const response = await fetchWithRetry(url, { signal });
  if (!response.ok || !response.body)
    throw new Error(`Audio stream failed: ${response.status}`);

  const pending = new Set(tracks);
  const started = new Set<number>();
  const reader = response.body.getReader();
  let remainder = new Uint8Array(0);
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      signal.throwIfAborted();
      onActivity();
      const data = new Uint8Array(remainder.length + value.length);
      data.set(remainder);
      data.set(value, remainder.length);
      const view = new DataView(data.buffer);
      let offset = 0;
      // Big-endian track index (u16), payload size (u32), then MP3 bytes.
      while (data.length - offset >= 6) {
        const track = view.getUint16(offset);
        const size = view.getUint32(offset + 2);
        if (!pending.has(track) || size > 64 * 1024)
          throw new Error("Invalid audio stream frame.");
        const end = offset + 6 + size;
        if (end > data.length) break;
        if (size) started.add(track);
        else {
          if (!started.has(track))
            throw new Error(`No audio for track ${track}.`);
          pending.delete(track);
        }
        await onSlice(track, data.subarray(offset + 6, end));
        offset = end;
      }
      remainder = data.subarray(offset);
    }
    if (remainder.length || pending.size)
      throw new Error("Audio stream ended before all tracks finished.");
  } finally {
    reader.releaseLock();
  }
}
