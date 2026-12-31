"use client";

import { Component, Suspense, useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { ACESFilmicToneMapping, SRGBColorSpace } from "three";
import { CAMERA_PRESETS, loadCameraView, saveCameraView, type CameraAngle, type CameraView } from "@/lib/camera-view";
import { INSTRUMENT_SPECS } from "@/lib/instrument";
import type { FretboardProps } from "./fretboard-2d";
import { InstrumentModel } from "./instrument-model";

type CameraCommand = { view: CameraView; id: number };

class SceneBoundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() { return { error: true }; }
  componentDidCatch(error: Error) { console.error("Fretboard renderer failed", error); }
  render() {
    return this.state.error
      ? <div className="grid h-72 place-items-center p-10 text-center text-xs text-muted" role="alert">3D rendering is unavailable in this browser. You can still practice in the 2D fretboard view.</div>
      : this.props.children;
  }
}

function CameraControls({ command }: { command: CameraCommand }) {
  const { camera } = useThree();
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const angle = useRef(command.view.angle);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  const persist = useCallback(() => {
    pending.current = null;
    const target = controls.current?.target;
    if (!target) return;
    saveCameraView({ angle: angle.current, position: camera.position.toArray(), target: target.toArray() });
  }, [camera]);

  useEffect(() => {
    const { position, target } = command.view;
    angle.current = command.view.angle;
    camera.position.set(...position);
    camera.lookAt(...target);
    controls.current?.target.set(...target);
    controls.current?.update();
  }, [camera, command]);

  useEffect(() => () => {
    if (pending.current) {
      clearTimeout(pending.current);
      persist();
    }
  }, [persist]);

  // Damping fires change events for several frames after the user lets go, so save once it settles.
  const onChange = () => {
    if (pending.current) clearTimeout(pending.current);
    pending.current = setTimeout(persist, 250);
  };

  return <OrbitControls ref={controls} onChange={onChange} minDistance={4} maxDistance={60} maxPolarAngle={Math.PI / 2 - 0.02} enableDamping />;
}

export default function Fretboard3D(props: FretboardProps) {
  const [command, setCommand] = useState<CameraCommand>(() => ({
    view: loadCameraView() ?? CAMERA_PRESETS.default,
    id: 0,
  }));
  const [initialCamera] = useState(() => ({ position: command.view.position, fov: 47 }));
  const angle = command.view.angle;
  const applyPreset = (next: CameraAngle) => setCommand((current) => ({ view: CAMERA_PRESETS[next], id: current.id + 1 }));
  return (
    <div className="relative h-[350px] overflow-hidden bg-[radial-gradient(ellipse_at_50%_38%,#1d2a21_0%,#111b18_58%,#0d1512_100%)] [@media(max-width:760px)]:h-80 [&_canvas]:touch-none">
      <div className="absolute right-6 top-4 z-10 flex gap-1.5 rounded-lg border border-[#35483c66] bg-[#101912a8] p-1 shadow-xl backdrop-blur-md max-md:right-4">
        {angle !== "player" && <button className="rounded border border-transparent bg-transparent px-2.5 py-2 text-[10px] text-[#b8cbb0] hover:border-[#4c6548] hover:bg-[#263527] hover:text-[#e1efda]" onClick={() => applyPreset("player")}>Player POV</button>}
        {angle !== "overhead" && <button className="rounded border border-transparent bg-transparent px-2.5 py-2 text-[10px] text-[#b8cbb0] hover:border-[#4c6548] hover:bg-[#263527] hover:text-[#e1efda]" onClick={() => applyPreset("overhead")}>Overhead</button>}
        {angle !== "default" && <button className="rounded border border-transparent bg-transparent px-2.5 py-2 text-[10px] text-[#b8cbb0] hover:border-[#4c6548] hover:bg-[#263527] hover:text-[#e1efda]" onClick={() => applyPreset("default")}>Default view</button>}
        <button className="rounded border border-transparent bg-transparent px-2.5 py-2 text-[10px] text-[#b8cbb0] hover:border-[#4c6548] hover:bg-[#263527] hover:text-[#e1efda]" onClick={() => applyPreset("default")}>Reset camera</button>
      </div>
      <SceneBoundary>
        <Canvas
          camera={{ ...initialCamera, far: 400 }}
          gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
          onCreated={({ gl }) => {
            gl.toneMapping = ACESFilmicToneMapping;
            gl.toneMappingExposure = 1.08;
            gl.outputColorSpace = SRGBColorSpace;
          }}
          role="img"
          aria-label={`Interactive 3D ${INSTRUMENT_SPECS[props.instrument].label.toLowerCase()}`}
          dpr={[2, 2.5]}
          fallback={<div className="grid h-72 place-items-center p-10 text-center text-xs text-muted" role="alert">WebGL is unavailable. Switch to the 2D fretboard to keep practicing.</div>}
        >
          <color attach="background" args={["#111b18"]} />
          <fog attach="fog" args={["#111b18", 24, 48]} />
          <ambientLight intensity={1.15} />
          <hemisphereLight args={["#d8e8d1", "#26352d", 1.25]} />
          <directionalLight
            position={[4, 9, 7]}
            intensity={3.2}
            color="#fff5dc"
          />
          <directionalLight position={[-8, 4, -5]} intensity={1.35} color="#b5d2ad" />
          <Suspense fallback={null}><InstrumentModel {...props} /></Suspense>
          <CameraControls command={command} />
        </Canvas>
      </SceneBoundary>
      <p className="pointer-events-none absolute bottom-2 z-10 w-full text-center text-[9px] text-[#91a58f] [text-shadow:0_1px_6px_#000]">Drag to orbit <span className="px-2.5 opacity-50">/</span> Scroll to zoom <span className="px-2.5 opacity-50">/</span> Right-drag to pan</p>
    </div>
  );
}
