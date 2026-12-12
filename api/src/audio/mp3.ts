import { createMp3Encoder } from 'wasm-media-encoders';

export const SAMPLE_RATE = 22_050;

export async function encodeMp3(frames: Iterable<readonly Float32Array[]>) {
  const encoder = await createMp3Encoder();
  encoder.configure({
    channels: 2,
    sampleRate: SAMPLE_RATE,
    outputSampleRate: SAMPLE_RATE,
    bitrate: 96,
  });
  const chunks: Buffer[] = [];
  for (const block of frames) chunks.push(Buffer.from(encoder.encode(block)));
  chunks.push(Buffer.from(encoder.finalize()));
  return Buffer.concat(chunks);
}
