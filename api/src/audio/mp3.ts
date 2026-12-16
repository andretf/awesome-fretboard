import { createMp3Encoder } from 'wasm-media-encoders';

export const SAMPLE_RATE = 22_050;

export async function createMp3Stream() {
  const encoder = await createMp3Encoder();
  encoder.configure({
    channels: 2,
    sampleRate: SAMPLE_RATE,
    outputSampleRate: SAMPLE_RATE,
    bitrate: 96,
  });
  return {
    encode(block: readonly Float32Array[]) {
      return Buffer.from(encoder.encode(block));
    },
    finalize() {
      return Buffer.from(encoder.finalize());
    },
  };
}

export async function encodeMp3(frames: Iterable<readonly Float32Array[]>) {
  const encoder = await createMp3Stream();
  const chunks: Buffer[] = [];
  for (const block of frames) chunks.push(encoder.encode(block));
  chunks.push(encoder.finalize());
  return Buffer.concat(chunks);
}
