export type ScoreSource = { scoreBytes: Uint8Array } | { alphaTex: string };

export interface TrackInfo {
  index: number;
  name: string;
  isPercussion: boolean;
}

export type AudioJob = ScoreSource &
  ({ kind: 'inspect' } | { kind: 'render'; track: number });

export type AudioResult =
  | { tracks: TrackInfo[] }
  | { audio: ArrayBuffer }
  | { error: { kind: 'bad-request' | 'internal'; message: string } };
