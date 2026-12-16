import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import {
  disableLogging,
  LogLevel,
  Synthesizer as FluidSynth,
} from 'js-synthesizer';

type FileStream = { hostFd: number };
interface FluidSynthModule {
  FS: {
    createDataFile(
      parent: string,
      name: string,
      data: Uint8Array,
      read: boolean,
      write: boolean,
    ): void;
    lookupPath(path: string): {
      node: {
        usedBytes: number;
        stream_ops: {
          open?(stream: FileStream): void;
          close?(stream: FileStream): void;
          read?(
            stream: FileStream,
            buffer: Uint8Array,
            offset: number,
            length: number,
            position: number,
          ): number;
        };
      };
    };
  };
  cwrap(
    name: string,
    result: 'number',
    args: ('number' | 'string')[],
  ): (synth: number, name: string, value: number) => number;
  _fluid_synth_get_settings(synth: number): number;
}

function exposeFile(fs: FluidSynthModule['FS'], path: string, name: string) {
  const size = statSync(path).size;
  fs.createDataFile('/', name, new Uint8Array(), true, false);
  const { node } = fs.lookupPath(`/${name}`);
  // Keep MEMFS seek behavior but read samples from disk instead of copying the bank into WASM.
  node.usedBytes = size;
  node.stream_ops = {
    ...node.stream_ops,
    open(stream) {
      stream.hostFd = openSync(path, 'r');
    },
    close(stream) {
      closeSync(stream.hostFd);
    },
    read(stream, buffer, offset, length, position) {
      return readSync(stream.hostFd, buffer, offset, length, position);
    },
  };
  return `/${name}`;
}

export async function initializeSoundfonts(primaryPath: string) {
  const nodeRequire = createRequire(__filename);
  const module = nodeRequire(
    'js-synthesizer/libfluidsynth',
  ) as FluidSynthModule;
  FluidSynth.initializeWithFluidSynthModule(module);
  await FluidSynth.waitForWasmInitialized();
  disableLogging(LogLevel.Error);

  const fallbackPath = resolve(
    dirname(nodeRequire.resolve('@coderline/alphatab')),
    'soundfont/sonivox.sf2',
  );
  const banks = [
    { path: fallbackPath, name: 'fallback.sf2' },
    { path: primaryPath, name: 'primary.sf2' },
  ].map(({ path, name }) => ({
    path,
    virtualPath: exposeFile(module.FS, path, name),
  }));
  const setInt = module.cwrap('fluid_settings_setint', 'number', [
    'number',
    'string',
    'number',
  ]);
  const load = module.cwrap('fluid_synth_sfload', 'number', [
    'number',
    'string',
    'number',
  ]);

  return (synth: FluidSynth) => {
    const raw = synth.getRawSynthesizer();
    const settings = module._fluid_synth_get_settings(raw);
    if (setInt(settings, 'synth.dynamic-sample-loading', 1) !== 0)
      throw new Error('Could not enable SoundFont sample loading on demand.');
    for (const { path, virtualPath } of banks) {
      if (load(raw, virtualPath, 1) < 0)
        throw new Error(`Could not load SoundFont: ${path}`);
    }
  };
}
