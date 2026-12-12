import * as alphaTab from '@coderline/alphatab';

export class InvalidRenderRequestError extends Error {}

export function createTrackMidi(
  score: alphaTab.model.Score,
  trackIndices: number[],
  settings: alphaTab.Settings,
  trackVolumes?: [number, number][],
): alphaTab.midi.MidiFile {
  if (score.masterBars.length > 500) {
    throw new InvalidRenderRequestError(
      'Scores longer than 500 bars cannot be rendered.',
    );
  }

  const selectedTracks = new Set(trackIndices);
  if (
    [...trackIndices, ...(trackVolumes?.map(([index]) => index) ?? [])].some(
      (index) => !score.tracks.some((track) => track.index === index),
    )
  ) {
    throw new InvalidRenderRequestError(
      'A selected track does not exist in this score.',
    );
  }

  const volumes = new Map(trackVolumes);
  for (const track of score.tracks) {
    if (volumes.has(track.index)) track.playbackInfo.volume = 127 / 8;
  }
  const midiFile = new alphaTab.midi.MidiFile();
  // SMF1 mode writes note bends as channel pitch bends, which standard MIDI players such as FluidSynth understand.
  const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(midiFile, true);
  new alphaTab.midi.MidiFileGenerator(score, settings, handler).generate();

  for (const track of midiFile.tracks) {
    for (let index = track.events.length - 1; index >= 0; index--) {
      const event = track.events[index];
      if ('channel' in event && !selectedTracks.has(event.track)) {
        track.events.splice(index, 1);
      } else if (
        event instanceof alphaTab.midi.ControlChangeEvent &&
        event.controller === alphaTab.midi.ControllerType.VolumeCoarse &&
        volumes.has(event.track)
      ) {
        event.value = Math.round(
          (event.value * volumes.get(event.track)!) / 100,
        );
      }
    }
  }

  return midiFile;
}
