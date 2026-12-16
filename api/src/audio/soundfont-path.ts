import { resolve } from 'node:path';

export function getSoundfontPath(): string {
  const override = process.env.SF2_SOUNDFONT_PATH;
  return override
    ? resolve(override)
    : resolve(__dirname, '../../assets/Realistic_Soundfont_V2_Libre_V1.sf2');
}
