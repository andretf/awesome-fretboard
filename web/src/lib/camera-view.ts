export type Vec3 = [number, number, number];
export type CameraAngle = "player" | "overhead" | "default";
export type CameraView = { angle: CameraAngle; position: Vec3; target: Vec3 };

export const CAMERA_VIEW_KEY = "awesome-fretboard:camera-view";
const LEGACY_CAMERA_VIEW_KEY = "fretme:camera-view";

export const CAMERA_PRESETS: Record<CameraAngle, CameraView> = {
  player: { angle: "player", position: [3.5, 4, 10.5], target: [0, 0, 0] },
  overhead: { angle: "overhead", position: [0, 13, 0.01], target: [0, 0, 0] },
  default: {
    angle: "default",
    position: [4.3591122174057455, 2.971664305152243, 4.91628656668745],
    target: [2.679948867571194, -0.035012059339151975, 0.08590287359456143],
  },
};

const isVec3 = (value: unknown): value is Vec3 =>
  Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === "number" && Number.isFinite(n));

export function parseCameraView(raw: string | null): CameraView | null {
  if (!raw) return null;
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== "object") return null;
    const { angle, position, target } = data as Record<string, unknown>;
    if ((angle !== "player" && angle !== "overhead" && angle !== "default") || !isVec3(position) || !isVec3(target)) return null;
    // Replace camera views produced by older factory presets.
    if (angle === "default" && target[1] === -1) {
      const [x, y, z] = position;
      const [targetX] = target;
      const dx = x - targetX;
      const dy = y - target[1];
      const previousLowView =
        z > 0 &&
        Math.abs(dx / z - 0.34 / 0.94) < 0.02 &&
        Math.abs(y / z - 0.28 / 0.94) < 0.02;
      const initialFactoryView =
        z > 0 &&
        Math.abs(dx) < 1e-6 &&
        Math.abs(dy / z - 0.78 / 0.62) < 0.02;
      if (previousLowView || initialFactoryView) return null;
    }
    // Replace the old factory view, but keep deliberately adjusted camera positions.
    if (angle === "player" && position.every((n, i) => Math.abs(n - [-3, 7, 8.5][i]) < 1e-6) && target.every((n) => Math.abs(n) < 1e-6)) {
      return CAMERA_PRESETS.player;
    }
    return { angle, position, target };
  } catch {
    return null;
  }
}

// Storage can throw (privacy mode, quota, disabled cookies); the camera should still work without it.
export function loadCameraView(): CameraView | null {
  try {
    const saved = window.localStorage.getItem(CAMERA_VIEW_KEY);
    if (saved) return parseCameraView(saved);
    return parseCameraView(window.localStorage.getItem(LEGACY_CAMERA_VIEW_KEY));
  } catch {
    return null;
  }
}

export function saveCameraView(view: CameraView) {
  try {
    window.localStorage.setItem(CAMERA_VIEW_KEY, JSON.stringify(view));
  } catch { }
}
