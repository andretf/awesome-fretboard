import { useId } from "react";
import { usePluckAges } from "./use-pluck-ages";
import { activeFretSpaces, FRET_LIGHT_HALF_LANE, fretboardLabel, fretPosition, guideMarkerOpacity, guideMarkerScale, markerPosition, noteName, pluckDisplacement, type ActiveNote, type GuideNote, type NoteLabels } from "@/lib/fretboard";
import type { InstrumentKind } from "@/lib/instrument";

export type FretboardProps = {
  tuning: number[];
  notes: ActiveNote[];
  guideNotes: GuideNote[];
  frets: number;
  capo: number;
  instrument: InstrumentKind;
  labels: NoteLabels;
};

const WOOD: Record<InstrumentKind, { from: string; to: string; inlay: string; inlayOpacity: number }> = {
  acoustic: { from: "#30271f", to: "#201c18", inlay: "#b9b19d", inlayOpacity: 0.27 },
  classical: { from: "#29221c", to: "#1b1714", inlay: "#b9b19d", inlayOpacity: 0.15 },
  electric: { from: "#c9a06a", to: "#a77f4f", inlay: "#1d1a17", inlayOpacity: 0.55 },
  bass: { from: "#3c2a1e", to: "#2a1d15", inlay: "#b9b19d", inlayOpacity: 0.3 },
  ukulele: { from: "#3d2b20", to: "#2a1e17", inlay: "#b9b19d", inlayOpacity: 0.27 },
  banjo: { from: "#2a221c", to: "#1c1814", inlay: "#b9b19d", inlayOpacity: 0.3 },
};
const NOTE_MARKER_SCALE = 1.5;

export default function Fretboard2D({ tuning, notes, guideNotes, frets, capo, instrument, labels }: FretboardProps) {
  const id = useId();
  const pluckAges = usePluckAges(notes);
  const wood = WOOD[instrument];
  const height = Math.max(210, tuning.length * 33);
  const top = 40;
  const bottom = height - 38;
  const spacing = (bottom - top) / Math.max(1, tuning.length - 1);
  const center = (top + bottom) / 2;
  const spreadAt = (fret: number) => 1 + fretPosition(fret, frets) * 0.18;
  const y = (index: number, bend = 0, fret = 0) =>
    center + (top + index * spacing + Math.max(-24, Math.min(24, bend * spacing)) - center) * spreadAt(fret);
  const edgeY = (edge: "top" | "bottom", fret: number) =>
    center + ((edge === "top" ? top - 20 : bottom + 20) - center) * spreadAt(fret);
  const x = (fret: number) => 95 + fretPosition(fret, frets) * 1025;
  const noteX = (fret: number) => 95 + markerPosition(fret, frets) * 1025;
  return (
    <div className="flex min-h-64 items-center overflow-x-auto pl-1 pr-6 pt-5 2xl:min-h-72 max-md:min-h-56 max-md:pt-4">
      <svg className="block w-full min-w-180" viewBox={`0 0 1160 ${height + 40}`} role="img" aria-label="Live fretboard, high strings at the top">
        <defs>
          <linearGradient id={`${id}-wood`} x2="0" y2="1">
            <stop stopColor={wood.from} /><stop offset="1" stopColor={wood.to} />
          </linearGradient>
          <linearGradient id={`${id}-light`} x1="0" x2="1" y1="0" y2="0">
            <stop stopColor="#bcf99f" stopOpacity=".04" />
            <stop offset=".5" stopColor="#bcf99f" stopOpacity=".35" />
            <stop offset="1" stopColor="#bcf99f" stopOpacity=".04" />
          </linearGradient>
          <radialGradient id={`${id}-glow`}>
            <stop stopColor="#d8ffba" stopOpacity=".75" />
            <stop offset="1" stopColor="#a5f57e" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${id}-crown`} x2="1" y2="0">
            <stop stopColor="#626a68" />
            <stop offset=".22" stopColor="#adb5b1" />
            <stop offset=".5" stopColor="#e1e4dc" />
            <stop offset=".76" stopColor="#a1aaa6" />
            <stop offset="1" stopColor="#555e5b" />
          </linearGradient>
        </defs>
        <path
          d={`M 95,${edgeY("top", 0)} L 1120,${edgeY("top", frets)} L 1120,${edgeY("bottom", frets)} L 95,${edgeY("bottom", 0)} Z`}
          fill={`url(#${id}-wood)`}
        />
        {activeFretSpaces(notes, capo, frets).map(({ fret, string, glow }) => {
          const row = tuning.length - string;
          const upper = (f: number) => Math.max(edgeY("top", f), y(row - FRET_LIGHT_HALF_LANE, 0, f));
          const lower = (f: number) => Math.min(edgeY("bottom", f), y(row + FRET_LIGHT_HALF_LANE, 0, f));
          return (
            <path
              key={`${fret}:${string}`}
              d={`M ${x(fret - 1)},${upper(fret - 1)} L ${x(fret)},${upper(fret)} L ${x(fret)},${lower(fret)} L ${x(fret - 1)},${lower(fret - 1)} Z`}
              fill={`url(#${id}-light)`}
              opacity={glow}
            />
          );
        })}
        {Array.from({ length: frets + 1 }, (_, fret) => (
          <g key={fret}>
            {fret === 0 ? (
              <line x1={x(fret)} x2={x(fret)} y1={edgeY("top", fret)} y2={edgeY("bottom", fret)} stroke="#e5ddc9" strokeWidth="6" />
            ) : (
              <>
                <path
                  d={`M ${x(fret) - 2},${edgeY("top", fret)} L ${x(fret) + 3},${edgeY("top", fret)} L ${x(fret) + 3},${edgeY("bottom", fret)} L ${x(fret) - 2},${edgeY("bottom", fret)} Z`}
                  fill="#090d0b"
                  opacity=".45"
                />
                <path
                  d={`M ${x(fret) - 2},${edgeY("top", fret)} L ${x(fret) + 2},${edgeY("top", fret)} L ${x(fret) + 2},${edgeY("bottom", fret)} L ${x(fret) - 2},${edgeY("bottom", fret)} Z`}
                  fill={`url(#${id}-crown)`}
                  stroke="#59615e"
                  strokeWidth=".6"
                />
                <line
                  x1={x(fret) - 0.8}
                  x2={x(fret) - 0.8}
                  y1={edgeY("top", fret)}
                  y2={edgeY("bottom", fret)}
                  stroke="#f0f2eb"
                  strokeWidth=".55"
                  opacity=".65"
                />
              </>
            )}
            {fret > 0 && <text x={noteX(fret)} y={edgeY("bottom", fret) + 32} textAnchor="middle" fill="#84918b" fontSize="12">{fret}</text>}
          </g>
        ))}
        {[3, 5, 7, 9, 12, 15, 17, 19, 21, 24].filter((f) => f <= frets).map((fret) => {
          const cx = noteX(fret);
          const double = fret % 12 === 0;
          return (
            <g key={fret} fill={wood.inlay} aria-hidden="true">
              <g opacity={wood.inlayOpacity}>
                <circle cx={cx} cy={height / 2 + (double ? -24 : 0)} r="5" />
                {double && <circle cx={cx} cy={height / 2 + 24} r="5" />}
              </g>
            </g>
          );
        })}
        {capo > 0 && (
          <path
            d={`M ${x(capo) - 7},${edgeY("top", capo)} L ${x(capo) + 7},${edgeY("top", capo)} L ${x(capo) + 7},${edgeY("bottom", capo)} L ${x(capo) - 7},${edgeY("bottom", capo)} Z`}
            fill="#798e86"
            opacity=".8"
          />
        )}
        {tuning.map((pitch, index) => {
          const note = notes.find((note) => note.string === tuning.length - index);
          const row = y(index, 0, 0);
          const displacement = note ? note.bend + note.vibrato : 0;
          const displayFret = note ? Math.min(frets, note.displayFret ?? note.fret) : 0;
          const contactX = Math.max(75, noteX(displayFret));
          const bridge: [number, number] = [1120, y(index, 0, frets)];
          const age = note && pluckAges.get(note.string);
          const vibration = note && age !== undefined ? pluckDisplacement(note, age) : undefined;
          const strokeWidth = 0.9 + index * 0.35;
          const points = note && displacement
            ? `75,${row} ${contactX},${y(index, displacement, displayFret)} ${bridge}`
            : `75,${row} ${bridge}`;
          let wire = <polyline points={points} fill="none" stroke="#b5b4a7" strokeWidth={strokeWidth} />;
          if (note && vibration) {
            const startX = displacement || note.fret > capo ? contactX : capo > 0 ? x(capo) : 75;
            const start: [number, number] = displacement
              ? [contactX, y(index, displacement, displayFret)]
              : [startX, row + (bridge[1] - row) * (startX - 75) / (bridge[0] - 75)];
            const [mx, my] = [(start[0] + bridge[0]) / 2, (start[1] + bridge[1]) / 2];
            // A quadratic peaks at half its control offset.
            const bow = (amount: number) => `${mx},${my + 2 * amount * spacing}`;
            wire = (
              <>
                <polyline points={`75,${row} ${start}`} fill="none" stroke="#b5b4a7" strokeWidth={strokeWidth} />
                <path d={`M ${start} Q ${bow(vibration.amplitude)} ${bridge} Q ${bow(-vibration.amplitude)} ${start} Z`} fill="#b5b4a7" opacity={Math.min(0.35, vibration.amplitude * 2)} />
                <path d={`M ${start} Q ${bow(vibration.offset)} ${bridge}`} fill="none" stroke="#b5b4a7" strokeWidth={strokeWidth} />
              </>
            );
          }
          return (
            <g key={index}>
              <text x="30" y={row + 5} fill="#d0d8d1" fontSize="15" fontWeight="600">{noteName(pitch)}</text>
              <text x="54" y={row + 4} fill="#65736e" fontSize="10">{index + 1}</text>
              {wire}
            </g>
          );
        })}
        {guideNotes.map((note) => {
          const cx = noteX(note.fret);
          const cy = y(tuning.length - note.string, 0, note.fret);
          return (
            <g key={note.id} opacity={guideMarkerOpacity(note)} style={{ transform: `translate(${cx}px, ${cy}px) scale(${NOTE_MARKER_SCALE * guideMarkerScale(note)})`, transition: "transform 140ms linear, opacity 140ms linear" }}>
              <title>{note.isDead ? "Dead note" : fretboardLabel(note, labels)}{note.isPalmMute ? " (palm muted)" : ""}</title>
              <circle r="6.5" fill="#f3bf77" />
              <text dy=".35em" fill="#332314" fontSize="8" fontWeight="800" textAnchor="middle">{fretboardLabel(note, labels)}</text>
              {note.isPalmMute && <PalmMuteBadge y={11} />}
            </g>
          );
        })}
        {notes.map((note) => {
          const displayFret = Math.min(frets, note.displayFret ?? note.fret);
          const cx = noteX(displayFret);
          const cy = y(
            tuning.length - note.string,
            note.bend + note.vibrato,
            displayFret,
          );
          const pressed = note.fret > capo;
          return (
            <g key={note.id} transform={`translate(${cx} ${cy}) scale(${NOTE_MARKER_SCALE})`}>
              <title>{note.isDead ? "Dead note" : fretboardLabel(note, labels)}{note.isPalmMute ? " (palm muted)" : ""}</title>
              <circle r="25" fill={`url(#${id}-glow)`} opacity={note.glow} />
              <circle r="15" fill="none" stroke="#d7ffbf" strokeWidth="1.5" strokeDasharray="17 4 2 4" opacity={note.glow} />
              <circle r="12" fill="#182c1b" stroke="#87c875" strokeWidth="1" />
              <circle r="9.5" fill={pressed ? "#c0f6a5" : "#263729"} stroke="#e0ffd0" strokeWidth="1.5" />
              <text dy=".35em" fill={pressed ? "#162015" : "#e0ffd0"} fontSize="9" fontWeight="800" textAnchor="middle">{fretboardLabel(note, labels)}</text>
              {note.isPalmMute && <PalmMuteBadge y={18} />}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function PalmMuteBadge({ y }: { y: number }) {
  return (
    <g transform={`translate(0 ${y})`}>
      <rect x="-10" y="-4" width="20" height="9" rx="3" fill="#332314" stroke="#f3bf77" strokeWidth=".6" />
      <text dy=".35em" fill="#f3bf77" fontSize="6" fontWeight="800" textAnchor="middle">PM</text>
    </g>
  );
}
