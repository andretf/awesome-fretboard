export type ScoreSource = { scoreBytes: Uint8Array } | { alphaTex: string };
export type StemPan = 'score' | 'center';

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
    | { kind: 'renderBatch'; tracks: number[]; pan: StemPan }
  );

export type AudioResult =
  | { tracks: TrackInfo[] }
  | { audio: ArrayBuffer }
  | { chunk: ArrayBuffer; track: number }
  | { trackDone: number }
  | { done: true }
  | { error: { kind: 'bad-request' | 'internal'; message: string } };
