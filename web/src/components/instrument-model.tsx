"use client";

import { memo, useEffect, useMemo, useRef, useState, type Ref } from "react";
import { useFrame } from "@react-three/fiber";
import { AdditiveBlending, Box2, CanvasTexture, CatmullRomCurve3, CubicBezierCurve3, Curve, DoubleSide, ExtrudeGeometry, Group, LineCurve3, Mesh, MeshBasicMaterial, Path, Quaternion, Shape, Sprite, SpriteMaterial, SRGBColorSpace, TubeGeometry, Vector2, Vector3 } from "three";
import { activeFretSpaces, FRET_LIGHT_HALF_LANE, fretboardLabel, fretPosition, guideMarkerOpacity, guideMarkerScale, markerPosition, pluckDisplacement, type ActiveNote, type GuideNote } from "@/lib/fretboard";
import { INSTRUMENT_SPECS, type InstrumentKind } from "@/lib/instrument";
import type { FretboardProps } from "./fretboard-2d";

export const NUT_X = -8.5;
export const FRETBOARD_LENGTH = 17;
const STRING_Y = 0.18;
const PRESSED_STRING_Y = 0.13;
const FRETBOARD_BOTTOM = -0.025;
const UP = new Vector3(0, 1, 0);

type Pt = [number, number];

const BODY_CIRCLE_SEGMENTS = 256;

type Finish = {
  top: string;
  sides: string;
  neck: string;
  fretboard: string;
  inlay: string;
  headstock: string;
  hardware: string;
  gloss?: boolean;
};

const FINISHES: Record<InstrumentKind, Finish> = {
  acoustic: { top: "#d8ad74", sides: "#5b3420", neck: "#6e4227", fretboard: "#2a201a", inlay: "#e7e0cd", headstock: "#1f1914", hardware: "#d9d4c4" },
  classical: { top: "#b9783f", sides: "#45271a", neck: "#7a4a2a", fretboard: "#1e1915", inlay: "#e7e0cd", headstock: "#45271a", hardware: "#c9a45a" },
  electric: { top: "#b41322", sides: "#981021", neck: "#bd8d57", fretboard: "#31201c", inlay: "#e7dfcc", headstock: "#d5a66f", hardware: "#b9c2c3", gloss: true },
  bass: { top: "#214767", sides: "#18314a", neck: "#c19a6e", fretboard: "#39271e", inlay: "#e7e0cd", headstock: "#d2b184", hardware: "#b9c2c3", gloss: true },
  ukulele: { top: "#a8652f", sides: "#7d4521", neck: "#8a5430", fretboard: "#3b281d", inlay: "#e7e0cd", headstock: "#7d4521", hardware: "#d9d4c4" },
  banjo: { top: "#ece6d6", sides: "#6b3f22", neck: "#5d3a22", fretboard: "#221b16", inlay: "#e7e0cd", headstock: "#221b16", hardware: "#d7dbdc" },
};

type Layout = {
  kind: InstrumentKind;
  finish: Finish;
  n: number;
  width: number;
  frets: number;
  fretboardEnd: number;
  k: number;
  bridgeX: number;
  joinX: number;
  bodyTop: number;
  x: (fret: number) => number;
  widthAt: (px: number) => number;
  z: (index: number, px?: number) => number;
  inch: (value: number) => number;
};

type ModelInput = Pick<FretboardProps, "tuning" | "frets" | "instrument">;

function layoutFor({ tuning, frets, instrument }: ModelInput): Layout {
  const spec = INSTRUMENT_SPECS[instrument];
  const scale = FRETBOARD_LENGTH / (1 - 2 ** (-frets / 12));
  const k = scale / spec.scaleInches;
  const inch = (value: number) => value * k;
  const n = tuning.length;
  const solid = instrument === "electric" || instrument === "bass";
  const bass = instrument === "bass";
  const nutWidth = Math.max(0.95, bass ? 1.625 + (n - 4) * 0.32 : 1.65 + (n - 6) * 0.26);
  const widthAt = (px: number) => solid
    ? k * (nutWidth + (bass ? 0.8 : 0.53) * Math.max(0, px - NUT_X) / FRETBOARD_LENGTH)
    : Math.max(2.2, n * 0.39);
  const x = (fret: number) => NUT_X + fretPosition(fret, frets) * FRETBOARD_LENGTH;
  return {
    kind: instrument,
    finish: FINISHES[instrument],
    n,
    width: widthAt(x(frets)),
    frets,
    fretboardEnd: x(frets) + inch(0.25),
    k,
    bridgeX: NUT_X + scale,
    joinX: x(spec.joinFret),
    bodyTop: solid ? -0.33 : instrument === "banjo" ? -0.3 : FRETBOARD_BOTTOM - 0.005,
    x,
    widthAt,
    z: (index: number, px = NUT_X) => {
      const span = widthAt(px) - (solid ? k * 0.25 : 0.36);
      return solid && n === 1 ? 0 : (index / Math.max(1, n - 1) - 0.5) * span;
    },
    inch,
  };
}

function smoothShape(points: Pt[], segments = 256): Shape {
  const curve = new CatmullRomCurve3(points.map(([px, pz]) => new Vector3(px, pz, 0)), true, "centripetal");
  return new Shape(curve.getPoints(segments).map((p) => new Vector2(p.x, p.y)));
}

function mirrored(half: Pt[]): Pt[] {
  return [...half, ...[...half].reverse().map(([u, v]): Pt => [u, -v])];
}

type Cubic = [number, number, number, number, number, number];

function curvedOutline(inch: Layout["inch"], origin: number, [x, z]: Pt, curves: Cubic[]): Shape {
  const shape = new Shape();
  shape.moveTo(origin + inch(x), inch(z));
  for (const [x1, z1, x2, z2, endX, endZ] of curves) {
    shape.bezierCurveTo(origin + inch(x1), inch(z1), origin + inch(x2), inch(z2), origin + inch(endX), inch(endZ));
  }
  shape.closePath();
  return shape;
}

function taperedBoard(l: Layout, start: number, end: number): Shape {
  const a = l.widthAt(start) / 2;
  const b = l.widthAt(end) / 2;
  return new Shape([new Vector2(start, a), new Vector2(end, b), new Vector2(end, -b), new Vector2(start, -a)]);
}

// Shapes are drawn in (x, z) world coordinates and extruded downward from `top`.
function Slab({ shape, top, depth, color, sideColor, bevel = 0.05, gloss, roughness = 0.6 }: {
  shape: Shape; top: number; depth: number; color: string; sideColor?: string; bevel?: number; gloss?: boolean; roughness?: number;
}) {
  const options = useMemo(() => ({ depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 48 }), [depth, bevel]);
  return (
    <mesh position={[0, top - bevel, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow receiveShadow>
      <extrudeGeometry args={[shape, options]} />
      {gloss
        ? <meshPhysicalMaterial attach="material-0" color={color} roughness={0.35} clearcoat={1} clearcoatRoughness={0.12} />
        : <meshStandardMaterial attach="material-0" color={color} roughness={roughness} />}
      {gloss
        ? <meshPhysicalMaterial attach="material-1" color={sideColor ?? color} roughness={0.35} clearcoat={1} clearcoatRoughness={0.12} />
        : <meshStandardMaterial attach="material-1" color={sideColor ?? color} roughness={roughness} />}
    </mesh>
  );
}

function Segment({ from, to, radius, color, metal = true }: { from: Vector3; to: Vector3; radius: number; color: string; metal?: boolean }) {
  const { x: ax, y: ay, z: az } = from;
  const { x: bx, y: by, z: bz } = to;
  const { position, quaternion, length } = useMemo(() => {
    const direction = new Vector3(bx - ax, by - ay, bz - az);
    return {
      position: new Vector3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2),
      quaternion: new Quaternion().setFromUnitVectors(UP, direction.clone().normalize()),
      length: direction.length(),
    };
  }, [ax, ay, az, bx, by, bz]);
  return (
    <mesh position={position} quaternion={quaternion}>
      <cylinderGeometry args={[radius, radius, length, 8]} />
      <meshStandardMaterial color={color} metalness={metal ? 0.85 : 0} roughness={metal ? 0.3 : 0.5} />
    </mesh>
  );
}

function Knob({ position, radius, height, color = "#ece8dc" }: { position: [number, number, number]; radius: number; height: number; color?: string }) {
  return (
    <mesh position={[position[0], position[1] + height / 2, position[2]]}>
      <cylinderGeometry args={[radius * 0.9, radius, height, 24]} />
      <meshStandardMaterial color={color} roughness={0.4} />
    </mesh>
  );
}

function Box({ position, size, color, metal, roughness = 0.5 }: { position: [number, number, number]; size: [number, number, number]; color: string; metal?: boolean; roughness?: number }) {
  return (
    <mesh position={position} castShadow>
      <boxGeometry args={size} />
      <meshStandardMaterial color={color} metalness={metal ? 0.85 : 0} roughness={metal ? 0.25 : roughness} />
    </mesh>
  );
}

function NoteLabel({ label, pressed, upcoming = false, palmMuted = false, materialRef, opacity = 1 }: { label: string; pressed: boolean; upcoming?: boolean; palmMuted?: boolean; materialRef?: Ref<SpriteMaterial>; opacity?: number }) {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = palmMuted ? 192 : 128;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Cannot create 3D fret labels: canvas rendering is unavailable.");
    context.fillStyle = upcoming ? "#6f6455" : pressed ? "#c0f6a5" : "#263729";
    context.beginPath();
    context.arc(64, 64, 60, 0, Math.PI * 2);
    context.fill();
    if (upcoming) {
      context.strokeStyle = "#a8957a";
      context.lineWidth = 4;
      context.stroke();
    } else if (!pressed) {
      context.strokeStyle = "#c0f6a5";
      context.lineWidth = 6;
      context.stroke();
    }
    context.fillStyle = upcoming ? "#e2d6c3" : pressed ? "#172516" : "#c0f6a5";
    context.font = `bold ${label.length > 2 ? 44 : label.length > 1 ? 54 : 66}px Arial`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(label, 64, 68);
    if (palmMuted) {
      context.fillStyle = "#332314";
      context.strokeStyle = "#f3bf77";
      context.lineWidth = 3;
      context.beginPath();
      context.roundRect(20, 134, 88, 42, 10);
      context.fill();
      context.stroke();
      context.fillStyle = "#f3bf77";
      context.font = "bold 30px Arial";
      context.fillText("PM", 64, 157);
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
  }, [label, pressed, upcoming, palmMuted]);
  useEffect(() => () => texture.dispose(), [texture]);
  const size = 0.4;
  return <sprite position={[0, 0.045, 0]} center={[0.5, palmMuted ? 2 / 3 : 0.5]} scale={[size, palmMuted ? size * 1.5 : size, size]} renderOrder={10}><spriteMaterial ref={materialRef} map={texture} transparent opacity={opacity} depthTest={false} /></sprite>;
}

function GuideMarker({ note, label, position }: { note: GuideNote; label: string; position: [number, number, number] }) {
  const group = useRef<Group>(null);
  const material = useRef<SpriteMaterial>(null);
  const near = (guideMarkerScale(note) - 0.5) * 2;
  const scale = guideMarkerScale(note);
  // Upcoming notes stay muted so the sounding note owns the spotlight.
  const opacity = guideMarkerOpacity(note) * (0.5 + 0.35 * near);
  const [entrance] = useState(() => scale * 0.7);
  useFrame((_, delta) => {
    const ease = 1 - Math.exp(-delta * 9);
    const current = group.current;
    if (current) current.scale.setScalar(current.scale.x + (scale - current.scale.x) * ease);
    if (material.current) material.current.opacity += (opacity - material.current.opacity) * ease;
  });
  return (
    <group ref={group} position={position} scale={entrance}>
      <NoteLabel label={label} pressed upcoming palmMuted={note.isPalmMute} materialRef={material} opacity={0} />
    </group>
  );
}

let fxTextures: { glow: CanvasTexture; beam: CanvasTexture } | null = null;

function nowPlayingTextures() {
  if (fxTextures) return fxTextures;
  const paint = (width: number, height: number, draw: (context: CanvasRenderingContext2D) => void) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Cannot create 3D note effects: canvas rendering is unavailable.");
    draw(context);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
  };
  const glow = paint(128, 128, (context) => {
    const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, "rgba(246,255,236,0.75)");
    gradient.addColorStop(0.3, "rgba(196,255,170,0.6)");
    gradient.addColorStop(0.55, "rgba(120,235,160,0.22)");
    gradient.addColorStop(1, "rgba(80,200,160,0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  });
  // Canvas top maps to the top of the cylinder, so the beam fades as it rises.
  const beam = paint(4, 128, (context) => {
    const gradient = context.createLinearGradient(0, 0, 0, 128);
    gradient.addColorStop(0, "rgba(180,255,220,0)");
    gradient.addColorStop(0.6, "rgba(190,255,190,0.35)");
    gradient.addColorStop(1, "rgba(235,255,225,1)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 4, 128);
  });
  fxTextures = { glow, beam };
  return fxTextures;
}

const SPARKS = 4;

/** Animated spotlight for a sounding note: breathing halo, light beam, pluck shockwaves and orbiting sparks. */
function NowPlayingFx({ glow }: { glow: number }) {
  const { glow: glowMap, beam: beamMap } = useMemo(() => nowPlayingTextures(), []);
  const halo = useRef<Sprite>(null);
  const beam = useRef<Mesh>(null);
  const waves = useRef<(Mesh | null)[]>([]);
  const sparks = useRef<(Sprite | null)[]>([]);
  const born = useRef<number | null>(null);
  useFrame(({ clock }) => {
    const now = clock.elapsedTime;
    born.current ??= now;
    const age = now - born.current;
    const energy = 0.5 + 0.5 * glow;
    const attack = Math.min(1, age / 0.12);
    if (halo.current) {
      const breathe = 1 + 0.08 * Math.sin(now * 7);
      halo.current.scale.setScalar((0.75 + 0.45 * energy) * breathe * (1 + 0.6 * Math.exp(-age * 6)));
      (halo.current.material as SpriteMaterial).opacity = attack * (0.45 + 0.45 * energy);
    }
    if (beam.current) {
      const fade = Math.min(1, age / 0.1) * Math.exp(-age / 1.6);
      beam.current.scale.set(1, 0.85 + 0.15 * Math.min(1, age / 0.1), 1);
      beam.current.rotation.y = now * 0.3;
      (beam.current.material as MeshBasicMaterial).opacity = 0.45 * fade;
    }
    waves.current.forEach((wave, index) => {
      if (!wave) return;
      const t = Math.max(0, age - index * 0.14) / 0.75;
      wave.visible = t > 0 && t < 1;
      const eased = 1 - (1 - Math.min(1, t)) ** 3;
      wave.scale.setScalar(0.6 + 3.2 * eased);
      (wave.material as MeshBasicMaterial).opacity = (1 - Math.min(1, t)) * 0.85;
    });
    sparks.current.forEach((spark, index) => {
      if (!spark) return;
      const angle = now * 2.6 + (index * Math.PI * 2) / SPARKS;
      const radius = 0.2 + 0.03 * Math.sin(now * 4 + index);
      spark.position.set(Math.cos(angle) * radius, 0.1 + 0.06 * Math.sin(now * 3 + index * 1.7), Math.sin(angle) * radius);
      spark.scale.setScalar(0.07 + 0.03 * Math.sin(now * 9 + index * 2));
      (spark.material as SpriteMaterial).opacity = attack * (0.5 + 0.5 * energy);
    });
  });
  const additive = { transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false } as const;
  return (
    <group>
      <sprite ref={halo} position={[0, 0.1, 0]} renderOrder={2}>
        <spriteMaterial map={glowMap} color="#c8ffb0" opacity={0} {...additive} />
      </sprite>
      <mesh ref={beam} position={[0, 0.5, 0]}>
        <cylinderGeometry args={[0.025, 0.1, 0.8, 24, 1, true]} />
        <meshBasicMaterial map={beamMap} color="#d8ffc8" side={DoubleSide} opacity={0} {...additive} />
      </mesh>
      {[0, 1].map((index) => (
        <mesh key={index} ref={(mesh) => { waves.current[index] = mesh; }} position={[0, 0.1, 0]} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
          <ringGeometry args={[0.085, 0.1, 48]} />
          <meshBasicMaterial color={index ? "#8ff5e0" : "#e6ffd6"} opacity={0} {...additive} />
        </mesh>
      ))}
      {Array.from({ length: SPARKS }, (_, index) => (
        <sprite key={index} ref={(sprite) => { sparks.current[index] = sprite; }} renderOrder={3}>
          <spriteMaterial map={glowMap} color={index % 2 ? "#9dffe6" : "#f2ffd8"} opacity={0} {...additive} />
        </sprite>
      ))}
    </group>
  );
}

/* ---------- Headstock ---------- */

type Post = { index: number; x: number; z: number; side: 1 | -1 };
const HEADSTOCK_LENGTH: Record<InstrumentKind, number> = { acoustic: 7, classical: 7.4, electric: 7.25, bass: 8.7, ukulele: 5.2, banjo: 7 };

function splitPosts(l: Layout, strings: number[], length: number, halfWidth: number): Post[] {
  const bassSide = strings.slice(Math.floor(strings.length / 2)).reverse();
  const trebleSide = strings.slice(0, Math.floor(strings.length / 2));
  const place = (side: number[], sign: 1 | -1): Post[] => side.map((index, j) => ({
    index,
    x: -length * (side.length === 1 ? 0.5 : 0.24 + j * (0.58 / (side.length - 1))),
    z: sign * (halfWidth - l.inch(0.55)),
    side: sign,
  }));
  return [...place(bassSide, 1), ...place(trebleSide, -1)];
}

function inlineHeadstock(l: Layout) {
  const bass = l.kind === "bass";
  const nut = l.widthAt(NUT_X) / (2 * l.k);
  const length = Math.max(HEADSTOCK_LENGTH[l.kind], 3 + (l.n - 1) * (bass ? 1.45 : 0.86));
  const edgeStart = nut + (bass ? 0.98 : 0.86);
  const edgeEnd = edgeStart - (bass ? 0.26 : 1.05);
  const edgeAt = (distance: number) => edgeStart + (edgeEnd - edgeStart) * (distance - 1.4) / (length - 2);
  const shape = curvedOutline(l.inch, 0, [0, nut], [
    [-0.62, nut, -0.8, edgeStart + 0.08, -1.4, edgeStart],
    [-(length + 0.8) / 2, (edgeStart + edgeEnd) / 2, -length + 0.6, edgeEnd, -length + 0.6, edgeEnd],
    [-length - 0.22, edgeEnd - 0.12, -length - 0.16, bass ? -1.65 : -1.8, -length + 0.5, bass ? -1.83 : -1.62],
    ...(bass
      ? [
          [-length + 1.1, -1.98, -length + 2.45, -1.82, -length + 3.05, -1.31],
          [-length + 4.3, -0.25, -3.08, -0.5, -2.27, -1.19],
          [-1.78, -1.64, -1.53, -1.62, -1.25, -1.27],
        ] satisfies Cubic[]
      : [
          [-length + 1.42, -1.42, -length + 2.12, -0.54, -length + 3.12, -0.55],
          [-length + 4.2, -0.55, -2.74, -1.19, -2.19, -1.61],
          [-1.78, -1.92, -1.49, -1.57, -1.18, -1.25],
        ] satisfies Cubic[]),
    [-0.72, -nut - 0.17, -0.45, -nut, 0, -nut],
  ]);
  const first = bass ? 1.95 : 1.78;
  const last = length - (bass ? 1.19 : 0.92);
  const posts = Array.from({ length: l.n }, (_, i) => {
    const distance = first + i * (last - first) / Math.max(1, l.n - 1);
    const edge = edgeAt(distance);
    return { index: l.n - i - 1, x: -l.inch(distance), z: l.inch(edge - (bass ? 0.46 : 0.33)), edge: l.inch(edge) };
  });
  return { shape, posts };
}

const CLOVER_KEY = smoothShape([
  [-0.2, -0.39], [-0.48, -0.21], [-0.54, 0.07], [-0.3, 0.2], [-0.28, 0.47], [0, 0.53],
  [0.28, 0.47], [0.3, 0.2], [0.54, 0.07], [0.48, -0.21], [0.2, -0.39],
], 44);

const InlineHeadstock = memo(function InlineHeadstock({ l }: { l: Layout }) {
  const { kind, finish, inch } = l;
  const { shape, posts } = inlineHeadstock(l);
  const bass = kind === "bass";
  const top = -0.12;
  const depth = inch(bass ? 0.57 : 0.53);
  const postTop = top + inch(bass ? 0.4 : 0.3);
  return (
    <group position={[NUT_X - 0.07, 0, 0]}>
      <Slab shape={shape} top={top} depth={depth} color={finish.headstock} sideColor={finish.neck} bevel={inch(0.075)} />
      {posts.map(({ index, x, z, edge }) => {
        const string = stringLook(l, index);
        const y = top - depth * 0.63;
        const keyZ = edge + inch(bass ? 0.62 : 0.39);
        return (
          <group key={index}>
            <Knob position={[x, top, z]} radius={inch(bass ? 0.26 : 0.19)} height={inch(0.045)} color={finish.hardware} />
            <Segment from={new Vector3(x, top, z)} to={new Vector3(x, postTop, z)} radius={inch(bass ? 0.15 : 0.105)} color={finish.hardware} />
            <Segment from={new Vector3(x, y, z)} to={new Vector3(x, y, keyZ)} radius={inch(bass ? 0.1 : 0.065)} color={finish.hardware} />
            {bass ? (
              <group position={[x, y, keyZ + inch(0.15)]} scale={l.k}>
                <Slab shape={CLOVER_KEY} top={0.1} depth={0.15} color={finish.hardware} bevel={0.04} roughness={0.3} />
              </group>
            ) : (
              <mesh position={[x, y, keyZ]} scale={[inch(0.3), inch(0.12), inch(0.24)]}>
                <sphereGeometry args={[1, 16, 12]} />
                <meshStandardMaterial color={finish.hardware} metalness={0.65} roughness={0.32} />
              </mesh>
            )}
            <Segment from={new Vector3(0.07, STRING_Y, l.z(index))} to={new Vector3(x, postTop - inch(0.1), z)} radius={string.radius} color={string.color} metal={string.metal} />
          </group>
        );
      })}
    </group>
  );
});

const Headstock = memo(function Headstock({ l }: { l: Layout }) {
  const { kind, finish, inch, width } = l;
  const hn = width / 2 + 0.06;
  const slotted = kind === "classical";
  const length = inch(HEADSTOCK_LENGTH[kind]);
  const halfWidth = Math.max(hn + inch(0.6), inch(kind === "ukulele" ? 1.4 : 1.75));
  const angle = slotted ? 0.2 : 0.24;
  const thickness = inch(0.55);
  const plateTop = FRETBOARD_BOTTOM - 0.01;
  const strings = Array.from({ length: kind === "banjo" && l.n === 5 ? 4 : l.n }, (_, i) => i);

  const shape = useMemo(() => {
    if (slotted) {
      const shape = new Shape();
      shape.moveTo(0, -hn);
      shape.lineTo(-inch(1), -halfWidth);
      shape.lineTo(-length + inch(0.6), -halfWidth);
      shape.quadraticCurveTo(-length - inch(0.2), -halfWidth * 0.5, -length + inch(0.25), 0);
      shape.quadraticCurveTo(-length - inch(0.2), halfWidth * 0.5, -length + inch(0.6), halfWidth);
      shape.lineTo(-inch(1), halfWidth);
      shape.lineTo(0, hn);
      shape.closePath();
      for (const sign of [-1, 1]) {
        const slot = new Path();
        const zc = sign * inch(0.55);
        const r = inch(0.28);
        slot.moveTo(-inch(1.5), zc - r);
        slot.lineTo(-length + inch(1.3), zc - r);
        slot.absarc(-length + inch(1.3), zc, r, -Math.PI / 2, Math.PI / 2, true);
        slot.lineTo(-inch(1.5), zc + r);
        slot.absarc(-inch(1.5), zc, r, Math.PI / 2, -Math.PI / 2, true);
        shape.holes.push(slot);
      }
      return shape;
    }
    return smoothShape([
      [0, hn], [-length * 0.2, halfWidth * 0.92], [-length * 0.6, halfWidth], [-length + inch(0.25), halfWidth * 0.96],
      [-length, halfWidth * 0.45], [-length - inch(0.2), 0], [-length, -halfWidth * 0.45], [-length + inch(0.25), -halfWidth * 0.96],
      [-length * 0.6, -halfWidth], [-length * 0.2, -halfWidth * 0.92], [-0.01, -hn],
    ]);
  }, [slotted, hn, halfWidth, length, inch]);

  const posts = slotted ? splitPosts(l, strings, length * 0.92, inch(1.1)) : splitPosts(l, strings, length, halfWidth);
  const postHeight = slotted ? 0 : inch(0.45);

  return (
    <group position={[NUT_X - 0.07, 0, 0]} rotation={[0, 0, angle]}>
      <Slab shape={shape} top={plateTop} depth={thickness} color={finish.headstock} sideColor={finish.neck} bevel={0.03} gloss={finish.gloss} />
      {posts.map((post) => {
        const top = plateTop + postHeight;
        const keyZ = post.side * (halfWidth + inch(0.55));
        const string = stringLook(l, post.index);
        const anchor = slotted
          ? new Vector3(post.x, plateTop - thickness * 0.5, post.z)
          : new Vector3(post.x, top - inch(0.12), post.z);
        return (
          <group key={post.index}>
            {slotted
              ? <Segment from={new Vector3(post.x, plateTop - thickness / 2, -halfWidth)} to={new Vector3(post.x, plateTop - thickness / 2, halfWidth)} radius={inch(0.09)} color="#efe8d6" metal={false} />
              : <Segment from={new Vector3(post.x, plateTop - thickness, post.z)} to={new Vector3(post.x, top, post.z)} radius={inch(0.1)} color={finish.hardware} />}
            <Segment from={new Vector3(post.x, plateTop - thickness / 2, post.side * halfWidth)} to={new Vector3(post.x, plateTop - thickness / 2, keyZ)} radius={inch(0.06)} color={finish.hardware} />
            <Box position={[post.x, plateTop - thickness / 2, keyZ + post.side * inch(0.2)]} size={[inch(0.62), inch(0.2), inch(0.45)]} color={slotted ? "#efe8d6" : finish.hardware} metal={!slotted} />
            <Segment from={new Vector3(0.07, STRING_Y, l.z(post.index))} to={anchor} radius={string.radius} color={string.color} metal={string.metal} />
          </group>
        );
      })}
    </group>
  );
});

/* ---------- Strings ---------- */

function stringLook(l: Layout, index: number): { radius: number; color: string; metal: boolean } {
  const wound = index >= Math.min(3, Math.ceil(l.n / 2));
  if (l.kind === "bass") return { radius: 0.018 + index * 0.005, color: "#c8ccc9", metal: true };
  if (l.kind === "ukulele") return { radius: 0.012 + index * 0.002, color: "#ece6d4", metal: false };
  if (l.kind === "classical") return wound
    ? { radius: 0.012 + index * 0.003, color: "#d9dad5", metal: true }
    : { radius: 0.013 + index * 0.002, color: "#f2ecdc", metal: false };
  if (l.kind === "electric") return { radius: 0.007 + index * 0.003, color: "#dfe3e1", metal: true };
  return { radius: 0.008 + index * 0.003, color: wound ? "#c2a77b" : "#dce1de", metal: true };
}

function noteX(l: Layout, fret: number): number {
  return NUT_X + markerPosition(fret, l.frets) * FRETBOARD_LENGTH;
}

function bentStringZ(l: Layout, index: number, px: number, bend: number): number {
  return l.z(index, px) + bend * (l.z(1, px) - l.z(0, px));
}

type StringPluck = Pick<ActiveNote, "string" | "isDead" | "isPalmMute"> & { tick: number };

const VIBRATION_AXIS = new Vector3(0, 0.3, 1).normalize();

/** Bows `base` like a string's fundamental mode, pinned at both ends. */
class VibratingCurve extends Curve<Vector3> {
  offset = 0;
  constructor(readonly base: Curve<Vector3>) {
    super();
  }
  override getPoint(t: number, target = new Vector3()): Vector3 {
    return this.base.getPoint(t, target).addScaledVector(VIBRATION_AXIS, Math.sin(Math.PI * t) * this.offset);
  }
}

function VibratingSpan({ base, look, pluck, spacing }: {
  base: Curve<Vector3>; look: ReturnType<typeof stringLook>; pluck: StringPluck; spacing: number;
}) {
  const core = useRef<Mesh>(null);
  const ghosts = useRef<(Mesh | null)[]>([]);
  const started = useRef<{ tick: number; at: number } | null>(null);
  const built = useRef<{ base: Curve<Vector3>; amplitude: number; offset: number } | null>(null);
  const { string, isDead, isPalmMute, tick } = pluck;
  useEffect(() => {
    const meshes = [core.current, ...ghosts.current];
    return () => meshes.forEach((mesh) => mesh?.geometry.dispose());
  }, []);
  useFrame(({ clock }) => {
    const now = clock.elapsedTime;
    if (started.current?.tick !== tick) started.current = { tick, at: now };
    const { amplitude, offset } = pluckDisplacement({ string, isDead, isPalmMute }, now - started.current.at);
    const previous = built.current;
    if (previous && previous.base === base && previous.offset === offset && previous.amplitude === amplitude) return;
    built.current = { base, amplitude, offset };
    const shape = (mesh: Mesh, displacement: number) => {
      const curve = new VibratingCurve(base);
      curve.offset = displacement * spacing;
      mesh.geometry.dispose();
      mesh.geometry = new TubeGeometry(curve, 40, look.radius, 8, false);
    };
    if (core.current) shape(core.current, offset);
    // Faint copies at the envelope's extremes read as the motion blur of a ringing string.
    ghosts.current.forEach((ghost, i) => {
      if (!ghost) return;
      ghost.visible = amplitude > 0;
      if (!ghost.visible) return;
      shape(ghost, i ? -amplitude : amplitude);
      (ghost.material as MeshBasicMaterial).opacity = Math.min(0.35, amplitude * 2);
    });
  });
  return (
    <>
      <mesh ref={core}>
        <meshStandardMaterial color={look.color} metalness={look.metal ? 0.85 : 0} roughness={look.metal ? 0.3 : 0.5} />
      </mesh>
      {[0, 1].map((i) => (
        <mesh key={i} ref={(mesh) => { ghosts.current[i] = mesh; }} visible={false}>
          <meshBasicMaterial color={look.color} transparent depthWrite={false} />
        </mesh>
      ))}
    </>
  );
}

function SpanWire({ curve, look }: { curve: Curve<Vector3>; look: ReturnType<typeof stringLook> }) {
  if (curve instanceof LineCurve3) return <Segment from={curve.v1} to={curve.v2} {...look} />;
  return (
    <mesh>
      <tubeGeometry args={[curve, 32, look.radius, 8, false]} />
      <meshStandardMaterial color={look.color} metalness={look.metal ? 0.85 : 0} roughness={look.metal ? 0.3 : 0.5} />
    </mesh>
  );
}

const StringWire = memo(function StringWire({ l, index, start, tailX, tailY, fret, pressed, bend, openX, pluck }: {
  l: Layout; index: number; start: number; tailX: number; tailY: number; fret?: number; pressed: boolean; bend: number;
  /** Where an unfretted string's vibrating length begins, e.g. at the capo. */
  openX: number;
  pluck?: StringPluck;
}) {
  const look = stringLook(l, index);
  const bridgeZ = l.z(index, l.bridgeX);
  const points = [new Vector3(start, STRING_Y, l.z(index, start))];
  if (fret !== undefined && (pressed || bend !== 0)) {
    const contact = noteX(l, fret);
    if (contact > start) {
      points.push(new Vector3(contact, pressed ? PRESSED_STRING_Y : STRING_Y, bentStringZ(l, index, contact, bend)));
    } else if (bend !== 0) {
      points[0].z = bentStringZ(l, index, start, bend);
    }
  }
  points.push(new Vector3(l.bridgeX, STRING_Y, bridgeZ));
  const spans: Curve<Vector3>[] = points.slice(1).map((to, i) => {
    const from = points[i];
    if (!pressed || points.length !== 3) return new LineCurve3(from, to);
    const control1 = from.clone().lerp(to, 1 / 3);
    const control2 = from.clone().lerp(to, 2 / 3);
    // Ease the vertical dip across each full span without changing the pitch bend.
    control1.y = from.y;
    control2.y = to.y;
    return new CubicBezierCurve3(from, control1, control2, to);
  });
  let vibrating = pluck ? spans.pop() : undefined;
  if (vibrating instanceof LineCurve3 && vibrating.v1.x < openX && openX < l.bridgeX) {
    const node = vibrating.getPoint((openX - vibrating.v1.x) / (l.bridgeX - vibrating.v1.x));
    spans.push(new LineCurve3(vibrating.v1, node));
    vibrating = new LineCurve3(node, vibrating.v2);
  }
  return (
    <group>
      {spans.map((curve, i) => <SpanWire key={i} curve={curve} look={look} />)}
      {vibrating && pluck && <VibratingSpan base={vibrating} look={look} pluck={pluck} spacing={Math.abs(l.z(1, l.bridgeX) - l.z(0, l.bridgeX))} />}
      <Segment from={points[points.length - 1]} to={new Vector3(tailX, tailY, bridgeZ * 0.92)} {...look} />
    </group>
  );
});

function Strings({ l, tailX, tailY, notes, capo }: { l: Layout; tailX: number; tailY: number; notes: ActiveNote[]; capo: number }) {
  const banjoDrone = l.kind === "banjo" && l.n === 5;
  return (
    <>
      {Array.from({ length: l.n }, (_, index) => {
        const start = banjoDrone && index === 4 ? l.x(5) : NUT_X;
        const note = notes.find((note) => note.string === l.n - index);
        const pluck = note?.pluckTick === undefined ? undefined : { string: note.string, isDead: note.isDead, isPalmMute: note.isPalmMute, tick: note.pluckTick };
        return <StringWire key={index} l={l} index={index} start={start} tailX={tailX} tailY={tailY} fret={note ? Math.min(l.frets, note.displayFret ?? note.fret) : undefined} pressed={!!note && note.fret > capo} bend={note ? note.bend + note.vibrato : 0} openX={capo > 0 ? l.x(capo) : start} pluck={pluck} />;
      })}
      {banjoDrone && (
        <group>
          <Segment from={new Vector3(l.x(5), STRING_Y - 0.02, l.width / 2)} to={new Vector3(l.x(5), STRING_Y - 0.02, l.width / 2 + l.inch(0.7))} radius={l.inch(0.07)} color="#efe8d6" metal={false} />
          <Box position={[l.x(5), STRING_Y - 0.02, l.width / 2 + l.inch(0.9)]} size={[l.inch(0.55), l.inch(0.2), l.inch(0.4)]} color="#efe8d6" />
        </group>
      )}
    </>
  );
}

/* ---------- Bodies ---------- */

function bridgeSpan(l: Layout) {
  return l.width - 0.2;
}

type FlatTopKind = "acoustic" | "classical" | "ukulele";
const FLAT_TOP_SCALE: Record<FlatTopKind, { u: number; v: number; depth: number }> = {
  acoustic: { u: 20 / 19.6, v: 15.6 / 15.2, depth: 4.6 },
  classical: { u: 1, v: 1, depth: 3.9 },
  ukulele: { u: 11 / 19.2, v: 8.3 / 14.4, depth: 2.6 },
};
// Half outlines in inches from the neck end of the body; mirrored across the centre line.
const DREADNOUGHT: Pt[] = [[0.25, 2.6], [1.4, 5.3], [4, 5.75], [7, 5.35], [9.5, 5.2], [12.2, 6.3], [15.2, 7.6], [17.9, 7.3], [19.3, 5], [19.6, 2]];
const CLASSICAL: Pt[] = [[0.2, 2.8], [1.2, 4.9], [4, 5.5], [7, 5.0], [9.6, 4.75], [12.2, 5.7], [15.1, 7.15], [17.7, 6.6], [19, 4.3], [19.2, 1.8]];

function FlatTopBody({ l }: { l: Layout }) {
  const { kind, finish, inch, joinX, bridgeX, bodyTop, width } = l;
  const scale = FLAT_TOP_SCALE[kind as FlatTopKind];
  const shape = useMemo(() => {
    const profile = kind === "acoustic" ? DREADNOUGHT : CLASSICAL;
    return smoothShape(mirrored(profile.map(([u, v]): Pt => [joinX + inch(u * scale.u), inch(v * scale.v)])));
  }, [joinX, inch, kind, scale]);
  const fretboardEnd = l.x(l.frets) + 0.12;
  const holeRadius = inch(kind === "ukulele" ? 1 : kind === "classical" ? 1.7 : 2);
  const holeX = Math.min(Math.max(joinX + inch(kind === "ukulele" ? 3.1 : 5.6), fretboardEnd + holeRadius + inch(0.45)), bridgeX - holeRadius - inch(1.2));
  const pickguard = useMemo(() => kind === "acoustic" ? smoothShape([
    [holeX - holeRadius * 0.2, -holeRadius - inch(0.2)], [holeX + holeRadius * 0.9, -holeRadius * 0.45 - inch(0.2)], [holeX + holeRadius * 1.35, -holeRadius - inch(0.7)],
    [holeX + holeRadius * 0.9, -holeRadius - inch(2.4)], [holeX - holeRadius * 0.2, -holeRadius - inch(2.0)], [holeX - holeRadius * 0.9, -holeRadius * 0.7 - inch(0.5)],
  ], 160) : null, [kind, holeX, holeRadius, inch]);
  const bridgeLength = inch(kind === "ukulele" ? 3.4 : kind === "classical" ? 7.2 : 6);
  return (
    <group>
      <Slab shape={shape} top={bodyTop} depth={inch(scale.depth)} color={finish.top} sideColor={finish.sides} bevel={inch(0.1)} roughness={0.55} />
      <mesh position={[holeX, bodyTop + 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]}><circleGeometry args={[holeRadius, BODY_CIRCLE_SEGMENTS]} /><meshStandardMaterial color="#0d0907" roughness={1} /></mesh>
      <mesh position={[holeX, bodyTop + 0.005, 0]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[holeRadius + inch(0.15), holeRadius + inch(kind === "classical" ? 0.75 : 0.4), BODY_CIRCLE_SEGMENTS]} /><meshStandardMaterial color={kind === "classical" ? "#6f8d55" : "#2b211b"} roughness={0.6} /></mesh>
      {kind === "classical" && <mesh position={[holeX, bodyTop + 0.006, 0]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[holeRadius + inch(0.3), holeRadius + inch(0.6), BODY_CIRCLE_SEGMENTS]} /><meshStandardMaterial color="#c99b4f" roughness={0.6} /></mesh>}
      {pickguard && <Slab shape={pickguard} top={bodyTop + 0.012} depth={0.01} color="#2b1710" bevel={0} roughness={0.3} />}
      <Box position={[bridgeX + inch(0.25), bodyTop + inch(0.16), 0]} size={[inch(kind === "acoustic" ? 1.25 : 1.05), inch(0.32), bridgeLength]} color="#251b15" />
      <Box position={[bridgeX, (bodyTop + inch(0.32) + STRING_Y - 0.02) / 2, 0]} size={[inch(0.12), STRING_Y - 0.02 - bodyTop - inch(0.32) + inch(0.06), bridgeSpan(l) + 0.1]} color="#efe8d6" />
      {kind === "acoustic"
        ? Array.from({ length: l.n }, (_, index) => <Knob key={index} position={[bridgeX + inch(0.55), bodyTop + inch(0.32), l.z(index) * 0.92]} radius={inch(0.11)} height={inch(0.08)} />)
        : <Box position={[bridgeX + inch(0.55), bodyTop + inch(0.38), 0]} size={[inch(0.4), inch(0.2), Math.min(bridgeLength * 0.6, width)]} color="#3a2a20" />}
    </group>
  );
}

function solidBodyOutline(l: Layout): Shape {
  const { inch, joinX } = l;
  const p = l.widthAt(joinX) / (2 * l.k) + 0.03;
  // Positive z is the bass-string side; x is measured from the neck heel toward the tail.
  return l.kind === "electric" ? curvedOutline(inch, joinX, [-2.65, p - 0.28], [
    [-1.78, p - 0.28, -1.87, 2.26, -2.58, 2.96],
    [-3.34, 3.75, -4.91, 3.62, -4.95, 4.22],
    [-4.98, 4.78, -4.19, 5.29, -3.25, 5.32],
    [-1.02, 5.47, 0.61, 4.47, 2.65, 4.48],
    [4.88, 4.49, 6.44, 6.19, 9.31, 6.21],
    [12.01, 6.22, 12.77, 3.63, 12.79, 0.13],
    [12.81, -3.45, 11.95, -6.18, 9.21, -6.21],
    [6.51, -6.27, 4.67, -4.61, 2.31, -4.6],
    [0.67, -4.6, -0.42, -5.49, -1.76, -5.27],
    [-3.06, -5.06, -2.78, -4.24, -1.54, -4.06],
    [-0.12, -3.84, 0.87, -2.71, 0.23, -p - 0.39],
    [0.1, -p - 0.03, -0.17, -p + 0.28, -0.48, -p + 0.28],
  ]) : curvedOutline(inch, joinX, [-2.13, p - 0.22], [
    [-1.58, p - 0.22, -1.75, 2.5, -2.57, 3.09],
    [-3.57, 3.81, -5.54, 3.73, -5.61, 4.4],
    [-5.7, 5.04, -4.4, 5.7, -3.25, 5.71],
    [-0.11, 5.73, 1.21, 4.89, 3.41, 4.88],
    [6.24, 4.86, 7.91, 6.59, 11.24, 6.54],
    [14.66, 6.49, 15.73, 3.4, 15.82, 0.36],
    [15.91, -3.71, 14.26, -6.57, 10.77, -6.62],
    [7.91, -6.67, 6.34, -5.18, 3.57, -5.16],
    [1.51, -5.13, 0.18, -5.7, -1.08, -5.41],
    [-2.94, -4.98, -2.97, -4.1, -1.74, -3.88],
    [-0.15, -3.59, 0.33, -2.36, -0.49, -p + 0.22],
  ]);
}

function solidPickguard(l: Layout): Shape {
  const { inch, joinX } = l;
  const p = l.widthAt(l.x(l.frets)) / (2 * l.k);
  return l.kind === "electric" ? curvedOutline(inch, joinX, [-0.65, p], [
    [-0.97, p + 0.15, -1.13, 2.01, -0.63, 2.1],
    [1.27, 2.32, 2.97, 2.01, 4.77, 2.61],
    [6.17, 3.06, 6.95, 2.84, 6.95, 1.66],
    [6.95, 0.48, 6.67, -0.43, 7.01, -1.78],
    [7.31, -3.04, 8.7, -4.31, 8.43, -5.03],
    [8.16, -5.65, 6.39, -4.95, 5.09, -4.5],
    [2.92, -3.77, 1.81, -3.46, 0.11, -3.89],
    [-0.61, -4.06, -1.35, -4.47, -1.35, -4.18],
    [-1.35, -3.90, 1.75, -2.45, 0.93, -p],
  ]) : curvedOutline(inch, joinX, [-0.7, p], [
    [-1.12, p + 0.25, -1.66, 2.02, -1.18, 2.45],
    [-0.31, 3.2, 2.13, 3.26, 4.14, 3.09],
    [6.3, 2.92, 7.51, 3.1, 8.68, 2.32],
    [9.87, 1.51, 8.73, 0.06, 8.92, -1.38],
    [9.01, -2.41, 11.33, -4.26, 12.12, -4.35],
    [12.91, -4.44, 11.37, -5.45, 10.39, -5.48],
    [7.89, -5.67, 5.95, -4.1, 3.06, -4.11],
    [0.8, -4.15, -1.17, -4.54, -1.03, -4.3],
    [-0.86, -4.01, 1.43, -2.92, 0.59, -p],
  ]);
}

function Pickup({ width, length, top, depth, color, roughness = 0.5 }: {
  width: number; length: number; top: number; depth: number; color: string; roughness?: number;
}) {
  const shape = useMemo(() => {
    const radius = width / 2;
    const end = length / 2 - radius;
    const outline = new Shape();
    outline.absarc(0, -end, radius, Math.PI, 2 * Math.PI, false);
    outline.absarc(0, end, radius, 0, Math.PI, false);
    outline.closePath();
    return outline;
  }, [width, length]);
  return <Slab shape={shape} top={top} depth={depth} color={color} bevel={0} roughness={roughness} />;
}

function SolidBody({ l }: { l: Layout }) {
  const { kind, finish, inch, joinX, bridgeX, bodyTop } = l;
  const bass = kind === "bass";
  const electricPickupWidth = inch(0.69);
  const bridgePickup = bridgeX - inch(2.1);
  const neckPickup = Math.max(bridgeX - inch(6.2), l.fretboardEnd + electricPickupWidth / 2 + inch(0.15));
  const pickups = [bridgePickup, (bridgePickup + neckPickup) / 2, neckPickup];
  const bassPickup = bridgeX - inch(5.65);
  const pickupLength = (px: number) => l.widthAt(px) + inch(0.42);
  const pickupTop = bodyTop + inch(0.34);
  const pickupDepth = inch(0.28);
  const guardTop = bodyTop + inch(0.065);
  const saddleSpan = Math.max(inch(0.4), l.z(l.n - 1, bridgeX) - l.z(0, bridgeX));
  return (
    <group>
      <Slab shape={solidBodyOutline(l)} top={bodyTop} depth={inch(bass ? 1.59 : 1.52)} color={finish.top} sideColor={finish.sides} bevel={inch(bass ? 0.22 : 0.29)} gloss />
      <Slab shape={solidPickguard(l)} top={guardTop} depth={inch(0.065)} color={bass ? "#dad2b4" : "#e2ded4"} sideColor="#403f3b" bevel={0.008} roughness={0.38} />
      {(bass ? [[1.7, 2.75], [8.2, 1.9], [10.28, -5.05], [3.28, -3.74]] : [[1.1, 2.04], [5.95, 2.56], [7.95, -4.97], [2.48, -3.51]]).map(([px, pz]) =>
        <Knob key={px} position={[joinX + inch(px), guardTop, inch(pz)]} radius={inch(0.067)} height={inch(0.035)} color="#919a99" />
      )}
      {bass ? [1, -1].map((side) => (
        <group key={side} position={[bassPickup + side * inch(0.38), 0, side * pickupLength(bassPickup) / 4]}>
          <Pickup width={inch(0.8)} length={pickupLength(bassPickup) / 2} top={pickupTop} depth={pickupDepth} color="#242525" />
        </group>
      )) : pickups.map((px, i) => (
        <group key={px} position={[px, 0, 0]} rotation={[0, i === 0 ? -0.14 : 0, 0]}>
          <Pickup width={electricPickupWidth} length={pickupLength(px)} top={pickupTop} depth={pickupDepth} color="#f6f0df" roughness={0.45} />
          {Array.from({ length: l.n }, (_, index) => <Knob key={index} position={[0, pickupTop, l.z(index, px)]} radius={inch(0.077)} height={0.012} color="#687373" />)}
        </group>
      ))}
      <Box position={[bridgeX + inch(bass ? 1 : 0.75), bodyTop + 0.06, 0]} size={[inch(bass ? 2.55 : 2.13), 0.1, saddleSpan + inch(0.56)]} color="#707b7c" metal />
      {Array.from({ length: l.n }, (_, index) => (
        <Box key={index} position={[bridgeX + inch(0.15), (bodyTop + STRING_Y) / 2 + 0.03, l.z(index, bridgeX)]} size={[inch(0.63), STRING_Y - bodyTop - 0.06, saddleSpan / Math.max(1, l.n - 1) * 0.82]} color={finish.hardware} metal />
      ))}
      {(bass ? [[8.25, -2.97], [9.8, -4.19]] : [[5.34, -2.43], [6.31, -3.33], [7.28, -4.18]]).map(([kx, kz]) => (
        <Knob key={kx} position={[joinX + inch(kx), guardTop, inch(kz)]} radius={inch(0.42)} height={inch(bass ? 0.49 : 0.38)} color={bass ? "#252929" : "#fffae8"} />
      ))}
      {!bass && <>
        <Segment from={new Vector3(joinX + inch(3.4), guardTop, -inch(2.75))} to={new Vector3(joinX + inch(3.03), guardTop + inch(0.38), -inch(2.88))} radius={inch(0.09)} color="#fff6dd" metal={false} />
        <group position={[bridgeX + inch(1.8), bodyTop, -inch(3.36)]} rotation={[0, 0.78, 0]}>
          <mesh position={[0, inch(0.03), 0]} scale={[inch(1.29), inch(0.1), inch(0.45)]}>
            <cylinderGeometry args={[1, 1, 1, 36]} />
            <meshStandardMaterial color={finish.hardware} metalness={0.65} roughness={0.25} />
          </mesh>
          <mesh position={[0, inch(0.084), 0]} scale={[inch(0.83), inch(0.016), inch(0.27)]}>
            <cylinderGeometry args={[1, 1, 1, 32]} />
            <meshStandardMaterial color="#303437" roughness={0.38} />
          </mesh>
        </group>
      </>}
    </group>
  );
}

function BanjoBody({ l }: { l: Layout }) {
  const { inch, bridgeX, bodyTop, finish, width } = l;
  const radius = inch(5.5);
  const cx = bridgeX - inch(2.1);
  const depth = inch(2.75);
  return (
    <group>
      <mesh position={[cx, bodyTop - depth / 2 - inch(0.15), 0]}><cylinderGeometry args={[radius + inch(0.35), radius + inch(0.35), depth, BODY_CIRCLE_SEGMENTS]} /><meshStandardMaterial color={finish.sides} roughness={0.5} /></mesh>
      <mesh position={[cx, bodyTop - depth - inch(0.6), 0]}><cylinderGeometry args={[radius + inch(1.4), radius + inch(1.1), inch(0.9), BODY_CIRCLE_SEGMENTS]} /><meshStandardMaterial color={finish.sides} roughness={0.45} /></mesh>
      <mesh position={[cx, bodyTop - 0.005, 0]}><cylinderGeometry args={[radius, radius, 0.02, BODY_CIRCLE_SEGMENTS]} /><meshStandardMaterial color={finish.top} roughness={0.85} /></mesh>
      <mesh position={[cx, bodyTop + 0.015, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[radius + inch(0.08), inch(0.12), 10, BODY_CIRCLE_SEGMENTS]} /><meshStandardMaterial color={finish.hardware} metalness={0.9} roughness={0.2} /></mesh>
      {Array.from({ length: 24 }, (_, i) => {
        const a = (i / 24) * Math.PI * 2;
        return <Box key={i} position={[cx + Math.cos(a) * (radius + inch(0.45)), bodyTop - inch(0.5), Math.sin(a) * (radius + inch(0.45))]} size={[inch(0.18), inch(0.9), inch(0.18)]} color={finish.hardware} metal />;
      })}
      <Box position={[bridgeX, (bodyTop + STRING_Y - 0.02) / 2, 0]} size={[inch(0.2), STRING_Y - 0.02 - bodyTop, width]} color="#c89a5b" />
      <Box position={[(bridgeX + inch(1.2) + cx + radius) / 2, bodyTop + inch(0.25), 0]} size={[cx + radius - bridgeX - inch(1.2), inch(0.12), inch(1.6)]} color={finish.hardware} metal />
    </group>
  );
}

const Body = memo(function Body({ l }: { l: Layout }) {
  if (l.kind === "electric" || l.kind === "bass") return <SolidBody l={l} />;
  if (l.kind === "banjo") return <BanjoBody l={l} />;
  return <FlatTopBody l={l} />;
});

function tailAnchor(l: Layout): [number, number] {
  const { kind, bridgeX, bodyTop, inch } = l;
  if (kind === "electric" || kind === "bass") return [bridgeX + inch(1.1), bodyTop + 0.12];
  if (kind === "banjo") return [bridgeX + inch(1.3), bodyTop + inch(0.35)];
  if (kind === "acoustic") return [bridgeX + inch(0.55), bodyTop + inch(0.36)];
  return [bridgeX + inch(0.6), bodyTop + inch(0.42)];
}

/* ---------- Neck ---------- */

const NeckShaft = memo(function NeckShaft({ l }: { l: Layout }) {
  const { kind, finish, inch, width, joinX } = l;
  const solid = kind === "electric" || kind === "bass";
  const start = NUT_X - 0.07;
  // Bolt-on necks end just past the last fret, inside the body pocket.
  const end = solid ? Math.max(joinX, l.x(l.frets)) + inch(0.24) : joinX + inch(kind === "banjo" ? 0.4 : 0.6);
  const length = end - start;
  const depth = solid ? inch(0.24) : 0.3;
  return (
    <group>
      {solid ? (
        <Slab shape={taperedBoard(l, start, end)} top={FRETBOARD_BOTTOM} depth={depth} color={finish.neck} bevel={0} />
      ) : (
        <mesh position={[(start + end) / 2, FRETBOARD_BOTTOM - depth / 2, 0]} castShadow>
          <boxGeometry args={[length, depth, width + 0.04]} />
          <meshStandardMaterial color={finish.neck} roughness={0.55} />
        </mesh>
      )}
      <mesh position={[(start + end) / 2, FRETBOARD_BOTTOM - depth, 0]} rotation={[0, 0, Math.PI / 2]} scale={[solid ? 0.47 : 0.55, 1, 1]}>
        <cylinderGeometry args={[l.widthAt(start) / 2 + (solid ? 0 : 0.02), l.widthAt(end) / 2 + (solid ? 0 : 0.02), length, 32, 1, false, Math.PI, Math.PI]} />
        <meshStandardMaterial color={finish.neck} roughness={0.55} />
      </mesh>
    </group>
  );
});

const FretLight = memo(function FretLight({ l, fret, string, glow }: { l: Layout; fret: number; string: number; glow: number }) {
  const shape = useMemo(() => {
    const start = l.x(fret - 1);
    const end = l.x(fret);
    const index = l.n - string;
    const corner = (x: number, side: number) => {
      const spacing = l.n > 1 ? l.z(1, x) - l.z(0, x) : l.widthAt(x);
      const edge = l.widthAt(x) / 2;
      const z = l.z(index, x) + side * FRET_LIGHT_HALF_LANE * spacing;
      return new Vector2(x, -Math.max(-edge, Math.min(edge, z)));
    };
    return new Shape([corner(start, -1), corner(end, -1), corner(end, 1), corner(start, 1)]);
  }, [l, fret, string]);
  return (
    <mesh position={[0, 0.058, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <shapeGeometry args={[shape]} />
      <meshBasicMaterial color="#b4f99b" transparent opacity={0.3 * glow} depthWrite={false} />
    </mesh>
  );
});

export function InstrumentModel(props: FretboardProps) {
  const { notes, guideNotes, capo, labels } = props;
  const { tuning, frets: fretCount, instrument } = props;
  const l = useMemo(() => layoutFor({ tuning, frets: fretCount, instrument }), [tuning, fretCount, instrument]);
  const { finish, frets, fretboardEnd, width, widthAt, x, z, kind } = l;
  const solid = kind === "electric" || kind === "bass";
  const board = useMemo(() => solid ? taperedBoard(l, NUT_X, fretboardEnd) : null, [l, solid, fretboardEnd]);
  const fretGeometry = useMemo(() => {
    const crown = new Shape();
    crown.moveTo(-0.05, 0);
    crown.quadraticCurveTo(-0.05, 0.04, 0, 0.04);
    crown.quadraticCurveTo(0.05, 0.04, 0.05, 0);
    crown.closePath();
    return new ExtrudeGeometry(crown, { depth: 1, bevelEnabled: false, curveSegments: 8 });
  }, []);
  useEffect(() => () => fretGeometry.dispose(), [fretGeometry]);
  const edgeAngle = -Math.atan2((widthAt(fretboardEnd) - widthAt(NUT_X)) / 2, fretboardEnd - NUT_X);
  const [tailX, tailY] = tailAnchor(l);
  const inlays = kind === "banjo" ? [5, 7, 10, 12, 15, 17, 19, 22] : [3, 5, 7, 9, 12, 15, 17, 19, 21, 24];
  return (
    <group>
      <Body l={l} />
      <NeckShaft l={l} />
      {solid ? <InlineHeadstock l={l} /> : <Headstock l={l} />}
      {board ? (
        <Slab shape={board} top={0.055} depth={0.08} color={finish.fretboard} bevel={0} roughness={0.7} />
      ) : (
        <mesh position={[(NUT_X + fretboardEnd) / 2, 0.015, 0]} receiveShadow>
          <boxGeometry args={[fretboardEnd - NUT_X, 0.08, width]} />
          <meshStandardMaterial color={finish.fretboard} roughness={0.7} />
        </mesh>
      )}
      {activeFretSpaces(notes, capo, frets).map(({ fret, string, glow }) => (
        <FretLight key={`${fret}:${string}`} l={l} fret={fret} string={string} glow={glow} />
      ))}
      <mesh position={[x(0), 0.09, 0]}>
        <boxGeometry args={[0.13, 0.16, widthAt(x(0))]} />
        <meshStandardMaterial color="#e7dfc9" roughness={0.25} />
      </mesh>
      {Array.from({ length: frets }, (_, index) => {
        const fret = index + 1;
        const fretWidth = widthAt(x(fret));
        return <mesh key={fret} geometry={fretGeometry} position={[x(fret), 0.055, -fretWidth / 2]} scale={[1, 1, fretWidth]}>
          <meshStandardMaterial color="#b5bfbb" metalness={0.8} roughness={0.24} />
        </mesh>
      })}
      {kind !== "classical" && inlays.filter((f) => f <= frets).map((fret) => {
        const px = noteX(l, fret);
        const double = fret % 12 === 0;
        return (
          <group key={fret}>
            {(double ? [-widthAt(x(fret)) / 4, widthAt(x(fret)) / 4] : [0]).map((offset) => (
              <mesh key={offset} position={[px, 0.061, offset]} rotation={[-Math.PI / 2, 0, 0]}>
                <circleGeometry args={[0.075, 24]} /><meshStandardMaterial color={finish.inlay} />
              </mesh>
            ))}
            {(double ? [px - 0.07, px + 0.07] : [px]).map((dotX) => (
              <mesh key={dotX} position={[dotX, 0.015, widthAt(dotX) / 2 + 0.002]} rotation={[0, edgeAngle, 0]}>
                <circleGeometry args={[0.036, 16]} /><meshStandardMaterial color={finish.inlay} />
              </mesh>
            ))}
          </group>
        );
      })}
      {kind === "classical" && [3, 5, 7, 9, 12].filter((fret) => fret <= frets).map((fret) => {
        const px = noteX(l, fret);
        return (
          <mesh key={fret} position={[px, 0.015, widthAt(px) / 2 + 0.002]} rotation={[0, edgeAngle, 0]}>
            <circleGeometry args={[0.036, 16]} /><meshStandardMaterial color={finish.inlay} />
          </mesh>
        );
      })}
      {capo > 0 && <mesh position={[x(capo) - 0.08, 0.19, 0]}>
        <boxGeometry args={[0.18, 0.19, widthAt(x(capo)) + 0.15]} /><meshStandardMaterial color="#6e857c" />
      </mesh>}
      <Strings l={l} tailX={tailX} tailY={tailY} notes={notes} capo={capo} />
      {guideNotes.map((note) => {
        const px = noteX(l, note.fret);
        return <GuideMarker key={note.id} note={note} label={fretboardLabel(note, labels)} position={[px, 0.245, z(l.n - note.string, px)]} />;
      })}
      {notes.map((note) => {
        const px = noteX(l, Math.min(l.frets, note.displayFret ?? note.fret));
        const pressed = note.fret > capo;
        return (
          <group key={note.id} position={[px, (pressed ? PRESSED_STRING_Y : STRING_Y) + 0.03, bentStringZ(l, l.n - note.string, px, note.bend + note.vibrato)]}>
            <NowPlayingFx glow={note.glow} />
            <mesh position={[0, 0.095, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[0.17, 0.19, 32]} />
              <meshBasicMaterial color="#d7ffbf" transparent opacity={note.glow} depthWrite={false} />
            </mesh>
            {pressed ? (
              <group>
                <mesh>
                  <cylinderGeometry args={[0.1, 0.1, 0.03, 24]} />
                  <meshStandardMaterial color="#c0f6a5" emissive="#89bd69" emissiveIntensity={0.9 * note.glow} />
                </mesh>
                <mesh position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                  <ringGeometry args={[0.105, 0.16, 32]} />
                  <meshBasicMaterial color="#d3ffc0" transparent opacity={0.8 * note.glow} depthWrite={false} />
                </mesh>
              </group>
            ) : (
              <mesh rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[0.072, 0.1, 24]} />
                <meshBasicMaterial color="#c0f6a5" />
              </mesh>
            )}
            <NoteLabel label={fretboardLabel(note, labels)} pressed={pressed} palmMuted={note.isPalmMute} />
          </group>
        );
      })}
    </group>
  );
}

export function instrumentExtent(props: ModelInput): { minX: number; maxX: number; halfWidth: number } {
  const l = layoutFor(props);
  if (l.kind === "electric" || l.kind === "bass") {
    const head = new Box2().setFromPoints(inlineHeadstock(l).shape.getPoints());
    const body = new Box2().setFromPoints(solidBodyOutline(l).getPoints()).expandByScalar(l.inch(0.29));
    return { minX: NUT_X - 0.07 + head.min.x - l.inch(0.075), maxX: body.max.x, halfWidth: Math.max(-body.min.y, body.max.y) };
  }
  const bodyLength = { acoustic: 20, classical: 19.2, ukulele: 11, banjo: 0 }[l.kind];
  const maxX = l.kind === "banjo" ? l.bridgeX - l.inch(2.1) + l.inch(6.9) : l.joinX + l.inch(bodyLength);
  const halfWidth = l.inch({ acoustic: 8, classical: 7.3, ukulele: 4.3, banjo: 6.9 }[l.kind]);
  return { minX: NUT_X - l.inch(HEADSTOCK_LENGTH[l.kind]), maxX, halfWidth };
}

