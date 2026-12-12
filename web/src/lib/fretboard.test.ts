import assert from "node:assert/strict";
import { test } from "node:test";
import { exporter, importer, midi, model, Settings } from "@coderline/alphatab";
import { PerspectiveCamera, Vector3 } from "three";
import { activeFretSpaces, fretboardLabel, guideMarkerOpacity, guideMarkerScale, markerPosition, pluckDisplacement, resolveChord, spelledNoteName, STANDARD_TUNING } from "./fretboard.ts";
import { buildFingerings as buildScoreFingerings, buildPracticeTimeline, DEMO, fretboardAtTick, staffInstrument } from "./alpha.ts";
import { detectInstrument } from "./instrument.ts";
import { CAMERA_PRESETS, parseCameraView } from "./camera-view.ts";
import { DEFAULT_PLAYER_SETTINGS, parsePlayerSettings } from "./player-settings.ts";

const buildFingerings = (staff: model.Staff) => buildScoreFingerings(staff, model);

test("marker labels switch between physical frets and score-aware note names", () => {
  const note = { id: 1, string: 6, fret: 3, pitch: 66, inferred: false };
  assert.equal(fretboardLabel(note, "frets"), "3");
  assert.equal(fretboardLabel(note, "notes"), "F#");
  assert.equal(fretboardLabel({ ...note, spelling: { name: "Gb", octave: 4 } }, "notes"), "Gb");
  assert.equal(fretboardLabel({ ...note, fret: 0, pitch: 64 }, "notes"), "E");
  assert.equal(fretboardLabel({ ...note, fret: 24, pitch: 88 }, "notes"), "E");
  assert.equal(fretboardLabel({ ...note, isDead: true }, "frets"), "X");
  assert.equal(fretboardLabel({ ...note, isDead: true }, "notes"), "X");
  assert.equal(fretboardLabel({ ...note, isPalmMute: true }, "frets"), "3");
});

test("authored positions preserve alphaTab string direction and add capo", () => {
  const { notes, unmapped } = resolveChord([
    { id: 1, string: 1, fret: 3, pitch: 45 },
    { id: 2, string: 6, fret: 0, pitch: 66 },
  ], STANDARD_TUNING, 2);
  assert.equal(unmapped, 0);
  assert.deepEqual(notes.map(({ string, fret, inferred }) => ({ string, fret, inferred })), [
    { string: 1, fret: 5, inferred: false },
    { string: 6, fret: 2, inferred: false },
  ]);
});

test("pitch-only chord uses distinct strings and reproduces every pitch", () => {
  const pitches = [52, 55, 59, 64];
  const { notes, unmapped } = resolveChord(pitches.map((pitch, id) => ({ id, string: -1, fret: -1, pitch })), STANDARD_TUNING);
  assert.equal(unmapped, 0);
  assert.equal(new Set(notes.map((note) => note.string)).size, pitches.length);
  for (const note of notes) {
    assert.equal(STANDARD_TUNING[STANDARD_TUNING.length - note.string] + note.fret, note.pitch);
    assert.equal(note.inferred, true);
  }
});

test("alternate tuning and capo constrain inferred notes", () => {
  const dropD = [64, 59, 55, 50, 45, 38];
  const { notes, unmapped } = resolveChord([
    { id: 1, string: -1, fret: -1, pitch: 40 },
    { id: 2, string: -1, fret: -1, pitch: 38 },
  ], dropD, 2);
  assert.equal(unmapped, 1);
  assert.equal(notes[0].string, 1);
  assert.equal(notes[0].fret, 2);
});

test("authored positions win conflicts and unplayable pitches are reported", () => {
  const { notes, unmapped } = resolveChord([
    { id: 1, string: -1, fret: -1, pitch: 40 },
    { id: 2, string: 1, fret: 2, pitch: 42 },
    { id: 3, string: -1, fret: -1, pitch: 15 },
    { id: 4, string: -1, fret: -1, pitch: 110 },
  ], STANDARD_TUNING);
  assert.equal(unmapped, 3);
  assert.deepEqual(notes.map((note) => note.id), [2]);
});

test("rests produce no markers and physical fret spacing narrows toward the body", () => {
  assert.deepEqual(resolveChord([], STANDARD_TUNING), { notes: [], unmapped: 0 });
  assert.ok(markerPosition(0) < 0);
  assert.ok(markerPosition(2) - markerPosition(1) > markerPosition(24) - markerPosition(23));
});

const xml = `<?xml version="1.0" encoding="utf-8"?>
<score-partwise version="4.0">
  <work><work-title>Import test study</work-title></work>
  <part-list>
    <score-part id="P1"><part-name>Guitar</part-name><score-instrument id="I1"><instrument-name>Guitar</instrument-name></score-instrument><midi-instrument id="I1"><midi-channel>1</midi-channel><midi-program>25</midi-program></midi-instrument></score-part>
    <score-part id="P2"><part-name>Second guitar</part-name></score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
      <direction><sound tempo="90"/></direction>
      <note><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><type>quarter</type></note>
      <note><chord/><pitch><step>G</step><octave>4</octave></pitch><duration>4</duration><type>quarter</type></note>
      <note><rest/><duration>4</duration><type>quarter</type></note>
      <note><pitch><step>G</step><octave>4</octave></pitch><duration>8</duration><type>half</type></note>
    </measure>
    <measure number="2"><direction><sound tempo="120"/></direction><note><pitch><step>A</step><octave>4</octave></pitch><duration>16</duration><type>whole</type></note><barline location="right"><repeat direction="backward"/></barline></measure>
  </part>
  <part id="P2"><measure number="1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>16</duration><type>whole</type></note></measure><measure number="2"><note><rest/><duration>16</duration><type>whole</type></note></measure></part>
</score-partwise>`;

test("MusicXML imports multiple tracks, chords, rests, repeats and tempo changes", () => {
  const score = importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(xml), new Settings());
  assert.equal(score.title.replace(/\s/g, " "), "Import test study");
  assert.equal(score.tracks.length, 2);
  const beats = score.tracks[0].staves[0].bars[0].voices[0].beats;
  assert.equal(beats[0].notes.length, 2);
  assert.equal(beats[1].isRest, true);
  assert.equal(score.masterBars[1].repeatCount, 2);
  assert.equal(score.masterBars[0].tempoAutomations[0].value, 90);
  assert.equal(score.masterBars[1].tempoAutomations[0].value, 120);
});

test("Guitar Pro .gp export/import round trip preserves the original study", () => {
  const settings = new Settings();
  const score = importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(xml), settings);
  const data = new exporter.Gp7Exporter().export(score, settings);
  const imported = importer.ScoreLoader.loadScoreFromBytes(data, settings);
  assert.equal(imported.title, score.title);
  assert.equal(imported.tracks.length, 2);
  assert.equal(imported.masterBars.length, 2);
  assert.equal(imported.tracks[0].staves[0].bars[0].voices[0].beats[0].notes.length, 2);
});

test("malformed scores fail explicitly", () => {
  assert.throws(() => importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode("not a score"), new Settings()));
});

test("the playable demo preserves authored low and high strings through Guitar Pro import", () => {
  const settings = new Settings();
  const tex = new importer.AlphaTexImporter();
  tex.initFromString(DEMO, settings);
  const original = tex.readScore();
  const bytes = new exporter.Gp7Exporter().export(original, settings);
  const score = importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
  const staff = score.tracks[0].staves[0];
  const resolved = buildFingerings(staff);
  const first = staff.bars[0].voices[0].beats[0];
  assert.equal(resolved.inferred, false);
  assert.equal(resolved.unmapped, 0);
  assert.equal(resolved.beats.get(first.id)?.notes[0].string, 1);
  assert.equal(resolved.beats.get(first.id)?.notes[0].pitch, 40);
  const chord = staff.bars[3].voices[0].beats[0];
  assert.equal(resolved.beats.get(chord.id)?.notes.length, 6);
});

test("MusicXML adapter builds inferred chord positions and empty rest markers", () => {
  const score = importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(xml), new Settings());
  const staff = score.tracks[0].staves[0];
  const result = buildFingerings(staff);
  const beats = staff.bars[0].voices[0].beats;
  assert.equal(result.inferred, true);
  assert.equal(result.unmapped, 0);
  assert.equal(result.beats.get(beats[0].id)?.notes.length, 2);
  assert.deepEqual(result.beats.get(beats[1].id)?.notes, []);
});

test("note names follow key changes and preserve authored enharmonic accidentals", () => {
  const tex = new importer.AlphaTexImporter();
  tex.initFromString(String.raw`\tuning E4 B3 G3 D3 A2 E2 . :1 2.2 | :1 2.2`, new Settings());
  const staff = tex.readScore().tracks[0].staves[0];
  staff.bars[0].keySignature = -2;
  staff.bars[1].keySignature = 2;
  const names = () => buildFingerings(staff).bars.map((notes) => notes.map((note) => spelledNoteName(note, true)));
  assert.deepEqual(names(), [["Db4"], ["C#4"]]);
  staff.bars[0].voices[0].beats[0].notes[0].accidentalMode = model.NoteAccidentalMode.ForceSharp;
  staff.bars[1].voices[0].beats[0].notes[0].accidentalMode = model.NoteAccidentalMode.ForceFlat;
  assert.deepEqual(names(), [["C#4"], ["Db4"]]);
});

test("key-aware spelling handles enharmonic naturals and octave boundaries", () => {
  const tex = new importer.AlphaTexImporter();
  tex.initFromString(String.raw`\tuning E4 B3 G3 D3 A2 E2 . :1 1.2 | :1 0.2`, new Settings());
  const staff = tex.readScore().tracks[0].staves[0];
  staff.bars[0].keySignature = 7;
  staff.bars[1].keySignature = -7;
  const names = buildFingerings(staff).bars.map((notes) => notes.map((note) => spelledNoteName(note, true)));
  assert.deepEqual(names, [["B#3"], ["Cb4"]]);
});

test("MusicXML pitch spelling overrides the key signature even without a printed accidental", () => {
  const input = xml.replace("<step>E</step><octave>4</octave>", "<step>D</step><alter>-1</alter><octave>4</octave>");
  const score = importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(input), new Settings());
  const notes = buildFingerings(score.tracks[0].staves[0]).bars[0];
  assert.equal(spelledNoteName(notes[0], true), "Db4");
});

test("chromatic naturals outside an extreme key still get a playable spelling", () => {
  const score = importer.ScoreLoader.loadAlphaTex(String.raw`\tuning E4 B3 G3 D3 A2 E2 . :1 1.2`, new Settings());
  const staff = score.tracks[0].staves[0];
  staff.bars[0].keySignature = -7;
  assert.equal(spelledNoteName(buildFingerings(staff).bars[0][0], true), "C4");
});

function playbackFixture(scoreText = String.raw`\tuning E4 B3 G3 D3 A2 E2
. \ro :4 (5.2{b (0 4 0)} 7.1 0.6) r (5.2{b (0 4 0)} 7.1) 2.5 | \rc 2 :1 12.1 | :1 0.6`) {
  const settings = new Settings();
  const tex = new importer.AlphaTexImporter();
  tex.initFromString(scoreText, settings);
  const score = tex.readScore();
  const generator = new midi.MidiFileGenerator(score, settings, new midi.AlphaSynthMidiFileHandler(new midi.MidiFile()));
  generator.generate();
  const positions = buildFingerings(score.tracks[0].staves[0]);
  const at = (tick: number, showCurrent = true) => {
    const frame = fretboardAtTick(generator.tickLookup, positions.beats, tick, showCurrent);
    assert.ok(frame);
    return frame;
  };
  return { at, bars: positions.bars, timing: generator.tickLookup.masterBars };
}

test("practice timeline preserves rests, tempo changes and repeated bar destinations", () => {
  const settings = new Settings();
  const tex = new importer.AlphaTexImporter();
  tex.initFromString(String.raw`\tempo 60 . \ro :4 0.6 r 2.5 r | :1 r | \tempo 120 \rc 2 :1 0.6`, settings);
  const score = tex.readScore();
  const generator = new midi.MidiFileGenerator(score, settings, new midi.AlphaSynthMidiFileHandler(new midi.MidiFile()));
  generator.generate();
  const timeline = buildPracticeTimeline(generator.tickLookup, score.tracks[0].staves[0]);
  assert.equal(timeline.duration, 20_000);
  assert.deepEqual(timeline.bars, [
    { barIndex: 0, startTick: 0, endTick: 3840, time: 0 },
    { barIndex: 2, startTick: 7680, endTick: 11520, time: 8000 },
    { barIndex: 0, startTick: 11520, endTick: 15360, time: 10000 },
    { barIndex: 2, startTick: 19200, endTick: 23040, time: 18000 },
  ]);
  assert.deepEqual(timeline.activity, [
    { start: 0, end: 1000 }, { start: 2000, end: 3000 },
    { start: 8000, end: 11000 }, { start: 12000, end: 13000 },
    { start: 18000, end: 20000 },
  ]);
});

test("practice timeline uses only the selected staff and accounts for tempo changes inside a bar", () => {
  const settings = new Settings();
  const tex = new importer.AlphaTexImporter();
  tex.initFromString(String.raw`\tempo 60 . :4 0.6 r 2.5 r | \tempo 120 :1 0.6`, settings);
  const score = tex.readScore();
  const change = score.masterBars[1].tempoAutomations[0];
  change.ratioPosition = 0.5;
  score.masterBars[0].tempoAutomations.push(change);
  score.masterBars[1].tempoAutomations = [];
  const generator = new midi.MidiFileGenerator(score, settings, new midi.AlphaSynthMidiFileHandler(new midi.MidiFile()));
  generator.generate();
  const timeline = buildPracticeTimeline(generator.tickLookup, score.tracks[0].staves[0]);
  assert.equal(timeline.duration, 5000);
  assert.equal(timeline.bars[1].time, 3000);
  assert.deepEqual(timeline.activity, [
    { start: 0, end: 1000 }, { start: 2000, end: 2500 }, { start: 3000, end: 5000 },
  ]);

  const imported = importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(xml), settings);
  const multiTrack = new midi.MidiFileGenerator(imported, settings, new midi.AlphaSynthMidiFileHandler(new midi.MidiFile()));
  multiTrack.generate();
  const selected = buildPracticeTimeline(multiTrack.tickLookup, imported.tracks[1].staves[0]);
  assert.deepEqual(selected.bars.map(({ barIndex }) => barIndex), [0, 0]);
  assert.equal(selected.activity.length, 2);
  assert.ok(Math.abs(selected.activity[0].end - 8000 / 3) < 0.001);
  for (const voice of imported.tracks[1].staves[0].bars[0].voices) {
    for (const beat of voice.beats) beat.notes = [];
  }
  const silent = buildPracticeTimeline(multiTrack.tickLookup, imported.tracks[1].staves[0]);
  assert.deepEqual(silent.bars, []);
  assert.deepEqual(silent.activity, []);
  assert.equal(silent.duration, selected.duration);
});

test("bends move only their own string toward the bass edge unless a lower string is playing", () => {
  const { at, timing } = playbackFixture();
  const displacements = (tick: number) => at(tick).notes.map(({ fret, bend }) => [fret, bend]);
  assert.deepEqual(displacements(0), [[5, 0], [7, 0], [0, 0]]);
  assert.deepEqual(displacements(240), [[5, -0.3], [7, 0], [0, 0]]);
  assert.deepEqual(displacements(480), [[5, -0.6], [7, 0], [0, 0]]);
  assert.deepEqual(displacements(720), [[5, -0.3], [7, 0], [0, 0]]);
  assert.deepEqual(at(960).notes, []);
  assert.deepEqual(displacements(1920 + 480), [[5, 0.6], [7, 0]]);
  assert.equal(at(timing[2].start).barIndex, 0);
  assert.deepEqual(displacements(timing[2].start + 480), displacements(480));
});

test("note glows decay over their duration and restart on strikes, repeats and seeks", () => {
  const { at, timing } = playbackFixture();
  for (const tick of [0, 240, 480, 720, 959]) {
    for (const note of at(tick).notes) {
      assert.ok(Math.abs(note.glow - (1 - tick / 960)) < 1e-10);
    }
  }
  assert.deepEqual(at(960).notes, []);
  assert.ok(at(1920).notes.every((note) => note.glow === 1));
  const withoutPluck = (tick: number) => at(tick).notes.map((note) => ({ ...note, pluckTick: undefined }));
  assert.deepEqual(withoutPluck(timing[2].start + 480), withoutPluck(480));
  // Repeats pick the strings again.
  assert.ok(at(timing[2].start + 480).notes.every((note) => note.pluckTick === timing[2].start));
  assert.ok(at(0).notes.every((note) => note.glow === 1));
  assert.deepEqual(at(0, false).notes, []);
});

test("dead notes and palm muting survive Guitar Pro import and appear on current and upcoming markers", () => {
  const settings = new Settings();
  const tex = new importer.AlphaTexImporter();
  tex.initFromString(String.raw`\tuning E4 B3 G3 D3 A2 E2 . :4 3.6 3.6{pm} x.6 3.6 |`, settings);
  const bytes = new exporter.Gp7Exporter().export(tex.readScore(), settings);
  const score = importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
  const staff = score.tracks[0].staves[0];
  const generator = new midi.MidiFileGenerator(score, settings, new midi.AlphaSynthMidiFileHandler(new midi.MidiFile()));
  generator.generate();
  const fingerings = buildFingerings(staff);
  assert.equal(fingerings.unmapped, 0);
  const at = (tick: number) => {
    const frame = fretboardAtTick(generator.tickLookup, fingerings.beats, tick, true);
    assert.ok(frame);
    return frame;
  };
  assert.equal(at(0).notes[0].isPalmMute, false);
  assert.ok(at(0).guideNotes.some((note) => note.isPalmMute && note.fret === at(0).notes[0].fret));
  assert.ok(at(0).guideNotes.some((note) => note.isDead && fretboardLabel(note, "notes") === "X"));
  assert.equal(at(960).notes[0].isPalmMute, true);
  assert.equal(fretboardLabel(at(960).notes[0], "frets"), "3");
  assert.equal(at(1920).notes[0].isDead, true);
  assert.equal(fretboardLabel(at(1920).notes[0], "frets"), "X");
  assert.equal(fretboardLabel(at(1920).notes[0], "notes"), "X");
});

test("vibrato oscillates the string slightly, with wide vibrato smaller than a bend", () => {
  const settings = new Settings();
  const tex = new importer.AlphaTexImporter();
  tex.initFromString(String.raw`\tuning E4 B3 G3 D3 A2 E2 . :1 5.2 |`, settings);
  const score = tex.readScore();
  const beat = score.tracks[0].staves[0].bars[0].voices[0].beats[0];
  const source = beat.notes[0];
  const generator = new midi.MidiFileGenerator(score, settings, new midi.AlphaSynthMidiFileHandler(new midi.MidiFile()));
  generator.generate();
  const fingerings = buildFingerings(score.tracks[0].staves[0]).beats;
  const noteAt = (tick: number) => {
    const frame = fretboardAtTick(generator.tickLookup, fingerings, tick, true);
    assert.ok(frame);
    const note = frame.notes.find(({ fret }) => fret === 5);
    assert.ok(note);
    return note;
  };

  source.vibrato = model.VibratoType.Slight;
  const slightUp = noteAt(90);
  const slightDown = noteAt(270);
  assert.ok(slightUp.vibrato * slightDown.vibrato < 0);
  assert.equal(slightUp.bend, 0);

  source.vibrato = model.VibratoType.Wide;
  const wideUp = noteAt(60);
  const wideDown = noteAt(180);
  assert.ok(wideUp.vibrato * wideDown.vibrato < 0);
  assert.ok(Math.abs(wideUp.vibrato) > Math.abs(slightUp.vibrato));
  assert.ok(Math.abs(wideUp.vibrato) < 0.3);
  assert.equal(wideUp.bend, 0);

  source.vibrato = model.VibratoType.None;
  beat.vibrato = model.VibratoType.Wide;
  assert.equal(noteAt(60).vibrato, wideUp.vibrato);
});

test("rolling guides show distinct positions across barlines and follow repeat passes and seeks", () => {
  const { at, timing } = playbackFixture();
  const guides = (tick: number, showCurrent = true) => {
    return at(tick, showCurrent).guideNotes.map(({ string, fret }) => [string, fret]);
  };
  assert.deepEqual(guides(480), []);
  assert.deepEqual(guides(960), [[5, 5], [6, 7], [2, 2]]);
  assert.deepEqual(guides(1920), [[2, 2], [6, 12]]);
  assert.deepEqual(guides(3000), [[6, 12]]);
  assert.deepEqual(guides(timing[1].start, false), [[6, 12]]);
  assert.deepEqual(guides(timing[1].start + 1920), [[5, 5], [6, 7], [1, 0]]);
  assert.deepEqual(guides(timing[3].start + 1920), [[1, 0]]);
  assert.deepEqual(guides(timing[2].start + 1920), [[2, 2], [6, 12]]);
  assert.deepEqual(guides(timing[4].end), []);
});

test("upcoming markers grow continuously as their onset approaches", () => {
  const { at } = playbackFixture();
  const sizes = (tick: number) => at(tick).guideNotes.map(guideMarkerScale);
  const waiting = sizes(961);
  assert.equal(waiting.length, 3);
  assert.equal(waiting[0], waiting[1]); // Notes in the same chord share a size.
  assert.ok(waiting.every((size, index) => size >= 0.5 && size <= 1 && (index === 0 || size <= waiting[index - 1])));
  const early = sizes(1440);
  const late = sizes(1919);
  assert.ok(late[0] > early[0] && late[0] > 0.99);
  assert.ok(Math.abs(sizes(1918)[0] - late[0]) < 0.01);
  assert.ok(at(961).guideNotes.every((note) => guideMarkerOpacity(note) > 0));
});

test("the guide window uses half the notated bar in a pickup and at a meter change", () => {
  const { at, timing } = playbackFixture(String.raw`\tuning E4 B3 G3 D3 A2 E2
. \ac :4 0.6 | \ts 6 8 :8 1.6 2.6 3.6 4.6 5.6 6.6 |
:8 7.6 8.6 9.6 10.6 11.6 12.6 | :2 r :4 r | :2 r :4 r | :2 r :4 13.6`);
  const frets = (tick: number) => at(tick).guideNotes.map(({ fret }) => fret);
  assert.deepEqual(frets(0), [1, 2, 3]);
  assert.deepEqual(frets(timing[1].start + 479), [2, 3, 4]);
  assert.deepEqual(frets(timing[1].start + 480), [3, 4, 5]);
  assert.deepEqual(frets(timing[3].start), []);
});

test("dense guides are not capped or truncated by a tempo change", () => {
  const lick = Array.from({ length: 16 }, (_, fret) => `${fret}.6`).join(" ");
  const { at } = playbackFixture(String.raw`\tempo 240
\tuning E4 B3 G3 D3 A2 E2 . :16 ${lick} | \tempo 60 :4 16.6 17.6 18.6 19.6`);
  const frets = (tick: number) => at(tick).guideNotes.map(({ fret }) => fret);
  assert.deepEqual(frets(0), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(frets(1200), [6, 7, 8, 9, 10, 11, 12, 13]);
  assert.deepEqual(frets(1920), [9, 10, 11, 12, 13, 14, 15, 16]);
});

test("active fret lighting is distinct per string, follows slides, and excludes open strings", () => {
  const note = { id: 1, string: 1, fret: 5, pitch: 69, inferred: false, bend: 0, vibrato: 0, glow: 0.4 };
  assert.deepEqual(activeFretSpaces([
    note,
    { ...note, id: 2, string: 2 },
    { ...note, id: 3, fret: 2 },
    { ...note, id: 4, displayFret: 8.6 },
    { ...note, id: 5, glow: 0.8 },
  ], 2, 20), [{ fret: 5, string: 1, glow: 0.8 }, { fret: 5, string: 2, glow: 0.4 }, { fret: 9, string: 1, glow: 0.4 }]);
  assert.deepEqual(activeFretSpaces([{ ...note, fret: 0 }], 0, 20), []);
});

test("slide markers travel between linked notes and into unlinked notes", () => {
  const settings = new Settings();
  const tex = new importer.AlphaTexImporter();
  tex.initFromString(String.raw`\tuning E4 B3 G3 D3 A2 E2 . :4 5.2{ss} 9.2 7.3{sib} 2.4{sia} |`, settings);
  const score = tex.readScore();
  const staff = score.tracks[0].staves[0];
  const generator = new midi.MidiFileGenerator(score, settings, new midi.AlphaSynthMidiFileHandler(new midi.MidiFile()));
  generator.generate();
  const fingerings = buildFingerings(staff).beats;
  const fretAt = (tick: number) => {
    const frame = fretboardAtTick(generator.tickLookup, fingerings, tick, true);
    assert.ok(frame);
    return frame.notes[0].displayFret;
  };
  assert.equal(fretAt(0), 5);
  assert.equal(fretAt(480), 5);
  assert.equal(fretAt(720), 7);
  assert.equal(fretAt(960), 9);
  assert.equal(fretAt(1920), 4);
  assert.equal(fretAt(2040), 5.5);
  assert.equal(fretAt(2160), 7);
  assert.equal(fretAt(2880), 5);
  assert.equal(fretAt(3000), 3.5);
  assert.equal(fretAt(3120), 2);
  assert.equal(markerPosition(1.5), (markerPosition(1) + markerPosition(2)) / 2);
});

test("picked treble strings swing less and reverse direction sooner than bass strings", () => {
  for (const string of [1, 2, 3]) {
    assert.ok(pluckDisplacement({ string }, 0).amplitude < 0.05);
    assert.ok(pluckDisplacement({ string }, 0.0086).offset < 0);
  }
  for (const string of [4, 5, 6]) {
    const { amplitude } = pluckDisplacement({ string }, 0);
    assert.ok(amplitude > 0.05 && amplitude < 0.07);
    assert.ok(pluckDisplacement({ string }, 0.0086).offset > 0);
    assert.ok(pluckDisplacement({ string }, 0.25 / (30.5 - (string - 1))).offset < 0);
  }
});

test("hammer-ons, pull-offs, legato slides and ties keep ringing from the last pick", () => {
  const settings = new Settings();
  const tex = new importer.AlphaTexImporter();
  tex.initFromString(String.raw`\tuning E4 B3 G3 D3 A2 E2 . :4 5.2{h} 7.2{h} 5.2 7.2{sl} | 9.2 9.2{ss} 11.2 -.2 |`, settings);
  const score = tex.readScore();
  const staff = score.tracks[0].staves[0];
  const generator = new midi.MidiFileGenerator(score, settings, new midi.AlphaSynthMidiFileHandler(new midi.MidiFile()));
  generator.generate();
  const fingerings = buildFingerings(staff).beats;
  const pluckAt = (tick: number) => fretboardAtTick(generator.tickLookup, fingerings, tick, true)?.notes[0].pluckTick;
  assert.deepEqual([0, 960, 1920, 2880, 3840, 4800, 5760, 6720].map(pluckAt), [0, 0, 0, 2880, 2880, 4800, 5760, 5760]);
});

test("slide-ins respect the capo and linked descending slides reach their destination", () => {
  const settings = new Settings();
  const tex = new importer.AlphaTexImporter();
  tex.initFromString(String.raw`\tuning E4 B3 G3 D3 A2 E2 . :4 1.2{sib} 9.3{sl} 5.3 r |`, settings);
  const score = tex.readScore();
  const staff = score.tracks[0].staves[0];
  staff.capo = 2;
  const generator = new midi.MidiFileGenerator(score, settings, new midi.AlphaSynthMidiFileHandler(new midi.MidiFile()));
  generator.generate();
  const fingerings = buildFingerings(staff).beats;
  const fretAt = (tick: number) => fretboardAtTick(generator.tickLookup, fingerings, tick, true, staff.capo)?.notes[0].displayFret;
  assert.equal(fretAt(0), 2);
  assert.equal(fretAt(240), 3);
  assert.equal(fretAt(1680), 9);
  assert.equal(fretAt(1920), 7);
});

test("pitch-only MusicXML slides keep inferred positions on the same string", () => {
  const input = `<?xml version="1.0"?>
  <score-partwise version="4.0">
    <part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list>
    <part id="P1"><measure number="1">
      <attributes><divisions>1</divisions><time><beats>2</beats><beat-type>4</beat-type></time></attributes>
      <note><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type><notations><slide type="start" number="1"/></notations></note>
      <note><pitch><step>A</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type><notations><slide type="stop" number="1"/></notations></note>
    </measure></part>
  </score-partwise>`;
  const settings = new Settings();
  const score = importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(input), settings);
  const staff = score.tracks[0].staves[0];
  const generator = new midi.MidiFileGenerator(score, settings, new midi.AlphaSynthMidiFileHandler(new midi.MidiFile()));
  generator.generate();
  const fingerings = buildFingerings(staff).beats;
  const [start, end] = staff.bars[0].voices[0].beats;
  assert.ok(start.notes[0].slideTarget);
  const from = fingerings.get(start.id)?.notes[0];
  const to = fingerings.get(end.id)?.notes[0];
  assert.ok(from && to);
  assert.equal(from.string, to.string);
  assert.equal(to.inferred, true);
  const moving = fretboardAtTick(generator.tickLookup, fingerings, 720, true)?.notes[0];
  assert.equal(moving?.displayFret, (from.fret + to.fret) / 2);
});

test("imported tracks are classified from MusicXML MIDI programs and Guitar Pro round trips", () => {
  const settings = new Settings();
  const score = importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(xml), settings);
  // MusicXML <midi-program>25</midi-program> is GM "Acoustic Guitar (nylon)".
  assert.deepEqual(staffInstrument(score.tracks[0].staves[0], model), { kind: "classical", source: "program" });
  assert.deepEqual(staffInstrument(score.tracks[1].staves[0], model), { kind: "acoustic", source: "default" });
  const tex = new importer.AlphaTexImporter();
  tex.initFromString(String.raw`\track "Part 1" \instrument 29
. 0.6 |`, settings);
  const gp = importer.ScoreLoader.loadScoreFromBytes(new exporter.Gp7Exporter().export(tex.readScore(), settings), settings);
  assert.deepEqual(staffInstrument(gp.tracks[0].staves[0], model), { kind: "electric", source: "program" });
});

test("instrument detection prefers explicit names, then programs, and trusts incompatible tunings", () => {
  const guitar = [64, 59, 55, 50, 45, 40];
  const cases: [string, number, number[], string][] = [
    ["Fretless Bass", 25, [], "bass"],
    ["Distortion Gtr", 0, guitar, "electric"],
    ["Ac. Guitar", 29, guitar, "acoustic"],
    ["Guitar 1", 25, [43, 38, 33, 28], "bass"],
    ["Seven", 29, [64, 59, 55, 50, 45, 40, 35], "electric"],
    ["Part 2", 0, [69, 64, 60, 67], "ukulele"],
    ["Part 3", 0, [62, 59, 55, 50, 67], "banjo"],
    ["Bassoon", 0, guitar, "acoustic"],
  ];
  for (const [name, program, tuning, kind] of cases) {
    assert.equal(detectInstrument({ name, program, tuning }).kind, kind, name);
  }
});

test("saved camera views round-trip and reject corrupt storage", () => {
  const view = { angle: "overhead", position: [1.5, 9, -2], target: [0.25, 0, 0] } as const;
  assert.deepEqual(parseCameraView(JSON.stringify(view)), view);
  for (const raw of [null, "", "{", "null", '{"angle":"side","position":[0,0,0],"target":[0,0,0]}', '{"angle":"player","position":[0,0],"target":[0,0,0]}', '{"angle":"player","position":[0,"1",0],"target":[0,0,0]}']) {
    assert.equal(parseCameraView(raw), null, String(raw));
  }
});

test("saved player settings round-trip and fall back per invalid field", () => {
  const saved = { view: "2d", showUpcomingNotes: false, labels: "notes", speed: 0.75, masterVolume: 40, outputMode: "midi" } as const;
  assert.deepEqual(parsePlayerSettings(JSON.stringify(saved)), saved);
  assert.deepEqual(parsePlayerSettings(JSON.stringify({ ...saved, speed: 9, labels: "names", masterVolume: "40" })), {
    ...saved,
    speed: DEFAULT_PLAYER_SETTINGS.speed,
    labels: DEFAULT_PLAYER_SETTINGS.labels,
    masterVolume: DEFAULT_PLAYER_SETTINGS.masterVolume,
  });
  for (const raw of [null, "", "{", "null", "[]"]) assert.deepEqual(parsePlayerSettings(raw), DEFAULT_PLAYER_SETTINGS, String(raw));
});

test("default camera uses the requested position and target and can be restored", () => {
  const view = {
    angle: "default",
    position: [4.3591122174057455, 2.971664305152243, 4.91628656668745],
    target: [2.679948867571194, -0.035012059339151975, 0.08590287359456143],
  };
  assert.deepEqual(CAMERA_PRESETS.default, view);
  assert.deepEqual(parseCameraView(JSON.stringify(view)), view);
});

test("Player POV projects the neck from the player's bass-string edge", () => {
  const { position, target } = CAMERA_PRESETS.player;
  const camera = new PerspectiveCamera(47, 3, 0.1, 100);
  camera.position.set(...position);
  camera.lookAt(...target);
  camera.updateMatrixWorld();
  const nut = new Vector3(-8.5, 0.18, 0).project(camera);
  const body = new Vector3(8.5, 0.18, 0).project(camera);
  const bass = new Vector3(0, 0.18, 1).project(camera);
  const treble = new Vector3(0, 0.18, -1).project(camera);
  assert.ok(nut.x < body.x, "nut is left of the body end");
  assert.ok(body.z < nut.z, "body end is closer than the headstock end");
  assert.ok(body.y < nut.y, "neck slopes down toward the body on screen");
  assert.ok(bass.y < treble.y && bass.z < treble.z, "bass edge is nearest the player");
  const elevation = Math.atan2(position[1], Math.hypot(position[0], position[2]));
  assert.ok(elevation > Math.PI / 12 && elevation < Math.PI / 6, "view is 15-30 degrees above the neck");
});

test("old factory POV updates without replacing a custom saved orbit", () => {
  const old = { angle: "player", position: [-3, 7.000000000000001, 8.5], target: [0, 0, 0] };
  assert.deepEqual(parseCameraView(JSON.stringify(old)), CAMERA_PRESETS.player);
  const custom = { ...old, position: [-2, 6, 9] };
  assert.deepEqual(parseCameraView(JSON.stringify(custom)), custom);
  assert.deepEqual(parseCameraView(JSON.stringify(CAMERA_PRESETS.overhead)), CAMERA_PRESETS.overhead);
});
