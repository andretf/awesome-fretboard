import * as alphaTab from '@coderline/alphatab';
import { createTrackMidi, InvalidRenderRequestError } from './track-midi';

describe('createTrackMidi', () => {
  const settings = new alphaTab.Settings();
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(
    String.raw`\track "Guitar" \tuning E4 B3 G3 D3 A2 E2 . :4 0.6 |
      \track "Drums" \tuning E4 B3 G3 D3 A2 E2 . :4 2.5 |`,
    settings,
  );
  score.tracks[1].staves[0].isPercussion = true;
  score.tracks[1].playbackInfo.primaryChannel = 9;
  score.tracks[1].playbackInfo.secondaryChannel = 9;

  function noteTracks(indices: number[]): number[] {
    const midi = createTrackMidi(score, indices, settings);
    return midi.tracks.flatMap((track) =>
      track.events
        .filter((event) => event.type === alphaTab.midi.MidiEventType.NoteOn)
        .map((event) => event.track),
    );
  }

  it('includes all selected tracks, including percussion', () => {
    expect(new Set(noteTracks([0, 1]))).toEqual(new Set([0, 1]));
    expect(new Set(noteTracks([1]))).toEqual(new Set([1]));
  });

  it('omits muted tracks and accepts silence', () => {
    expect(new Set(noteTracks([0]))).toEqual(new Set([0]));
    expect(noteTracks([])).toEqual([]);
    expect(
      createTrackMidi(score, [], settings).toBinary().length,
    ).toBeGreaterThan(0);
  });

  it('rejects nonexistent tracks', () => {
    expect(() => createTrackMidi(score, [2], settings)).toThrow(
      InvalidRenderRequestError,
    );
    expect(() => createTrackMidi(score, [0], settings, [[2, 50]])).toThrow(
      InvalidRenderRequestError,
    );
  });

  it('retains the imported volume when no override is provided', () => {
    score.tracks[0].playbackInfo.volume = 4;
    const midi = createTrackMidi(score, [0], settings);
    expect(
      midi.tracks
        .flatMap((track) =>
          track.events.filter(
            (event): event is alphaTab.midi.ControlChangeEvent =>
              event instanceof alphaTab.midi.ControlChangeEvent &&
              event.track === 0 &&
              event.controller === alphaTab.midi.ControllerType.VolumeCoarse,
          ),
        )
        .map((event) => event.value),
    ).toContain(32);
  });

  it('applies independent volume overrides, including raising a silent track', () => {
    score.tracks[0].playbackInfo.volume = 0;
    const midi = createTrackMidi(score, [0, 1], settings, [
      [0, 50],
      [1, 0],
    ]);
    const volumes = midi.tracks.flatMap((track) =>
      track.events.filter(
        (event): event is alphaTab.midi.ControlChangeEvent =>
          event instanceof alphaTab.midi.ControlChangeEvent &&
          event.controller === alphaTab.midi.ControllerType.VolumeCoarse,
      ),
    );
    expect(
      volumes.filter((event) => event.track === 0).map((event) => event.value),
    ).toEqual(expect.arrayContaining([64]));
    expect(
      volumes.filter((event) => event.track === 1).map((event) => event.value),
    ).toEqual(expect.arrayContaining([0]));
    expect(() => midi.toBinary()).not.toThrow();
  });

  it('preserves imported Guitar Pro pan unless centered stems are requested', () => {
    const source = alphaTab.importer.ScoreLoader.loadAlphaTex(
      String.raw`\track "Left" . :4 0.6
        \track "Right" . :4 2.5`,
      settings,
    );
    source.tracks[0].playbackInfo.balance = 0;
    source.tracks[1].playbackInfo.balance = 16;
    const bytes = new alphaTab.exporter.Gp7Exporter().export(source, settings);
    const imported = alphaTab.importer.ScoreLoader.loadScoreFromBytes(
      bytes,
      settings,
    );
    const panEvents = (track: number, pan?: 'center') =>
      createTrackMidi(imported, [track], settings, [[track, 100]], pan)
        .events.filter(
          (event): event is alphaTab.midi.ControlChangeEvent =>
            event instanceof alphaTab.midi.ControlChangeEvent &&
            event.controller === alphaTab.midi.ControllerType.PanCoarse,
        )
        .map((event) => event.value);

    expect(new Set(panEvents(0))).toEqual(new Set([0]));
    expect(new Set(panEvents(1))).toEqual(new Set([127]));
    expect(
      new Set([...panEvents(0, 'center'), ...panEvents(1, 'center')]),
    ).toEqual(new Set([64]));
    expect(new Set(panEvents(1))).toEqual(new Set([127]));
  });

  it('renders note bends as standard channel pitch bends', () => {
    const bent = alphaTab.importer.ScoreLoader.loadAlphaTex(
      String.raw`\tuning E4 B3 G3 D3 A2 E2 . :4 7.3{b (0 4)}`,
      settings,
    );
    const midi = createTrackMidi(bent, [0], settings);
    const events = midi.tracks.flatMap((track) => track.events);
    expect(
      events.some(
        (event) => event.type === alphaTab.midi.MidiEventType.PerNotePitchBend,
      ),
    ).toBe(false);
    const bends = events.filter(
      (event): event is alphaTab.midi.PitchBendEvent =>
        event instanceof alphaTab.midi.PitchBendEvent,
    );
    expect(Math.max(...bends.map((event) => event.value))).toBeGreaterThan(
      8192,
    );
    expect(() => midi.toBinary()).not.toThrow();
  });
});
