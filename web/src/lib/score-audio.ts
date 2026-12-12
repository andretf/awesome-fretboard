export type ScoreSource =
  { kind: "file"; file: File } | { kind: "alphaTex"; text: string };

const scoresUrl =
  (process.env.NEXT_PUBLIC_AUDIO_API_URL ?? "http://localhost:3001/v1")
    .replace(/\/(?:audio\/render|scores)\/?$/, "")
    .replace(/\/$/, "") + "/scores";

type Manifest = { id: string; tracks: { index: number }[] };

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
  return upload(source, signal);
}

class ScoreExpired extends Error {}

export async function fetchStems(
  source: ScoreSource,
  signal: AbortSignal,
  progress: (loaded: number, total: number) => void,
) {
  let score = await findScore(source, signal);
  for (let attempt = 0; ; attempt++) {
    const requests = new AbortController();
    const requestSignal = AbortSignal.any([signal, requests.signal]);
    const result = new Map<number, Blob>();
    let next = 0;
    progress(0, score.tracks.length);
    try {
      await Promise.all(
        Array.from({ length: Math.min(4, score.tracks.length) }, async () => {
          while (next < score.tracks.length) {
            const { index } = score.tracks[next++];
            const response = await fetchWithRetry(
              `${scoresUrl}/${score.id}/tracks/${index}/audio`,
              { signal: requestSignal },
            );
            if (response.status === 404) throw new ScoreExpired();
            if (!response.ok)
              throw new Error(
                `Track ${index} audio failed: ${response.status} ${await response.text()}`,
              );
            const blob = await response.blob();
            requestSignal.throwIfAborted();
            result.set(index, blob);
            progress(result.size, score.tracks.length);
          }
        }),
      );
      return result;
    } catch (error) {
      requests.abort();
      if (!(error instanceof ScoreExpired) || attempt > 0) throw error;
      score = await upload(source, signal);
    }
  }
}
