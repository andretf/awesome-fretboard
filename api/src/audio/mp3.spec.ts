import { encodeMp3 } from './mp3';

test('stereo tracks with identical frame counts yield equal-length CBR MP3 streams', async () => {
  const silence = new Float32Array(22_050);
  const tone = Float32Array.from(silence, (_, i) => 0.4 * Math.sin(i / 8));
  const [silent, audible] = await Promise.all([
    encodeMp3([[silence, silence]]),
    encodeMp3([[tone, tone]]),
  ]);
  expect(silent.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xf3]));
  expect(audible.byteLength).toEqual(silent.byteLength);
  expect(audible.byteLength).toBeGreaterThanOrEqual(12_000);
  expect(audible.byteLength).toBeLessThan(13_000);
  expect(audible.equals(silent)).toBe(false);
});
