export type ScoreSource = { scoreBytes: Uint8Array } | { alphaTex: string };

export interface TrackInfo {
  index: number;
  name: string;
  isPercussion: boolean;
  durationMs: number;
}

export type AudioJob = ScoreSource &
  (
    | { kind: 'inspect' }
    | { kind: 'render'; track: number }
    | { kind: 'renderBatch'; tracks: number[] }
  );

export type AudioResult =
  | { tracks: TrackInfo[] }
  | { audio: ArrayBuffer }
  | { chunk: ArrayBuffer; track: number }
  | { trackDone: number }
  | { done: true }
  | { error: { kind: 'bad-request' | 'internal'; message: string } };
