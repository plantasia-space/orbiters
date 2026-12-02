// The voice's one camera lens, as the Lens modules share it. It owns the camera's projection and
// nothing else: where the camera is and what it looks at stay the scene's, so the two run on the same
// frame without fighting. A voice has its own camera, so a lens never reaches a sibling Orbiter's.
//
// A module claims the lens and asks how far it opens and slides; several claims compose by the strongest
// of each. With nothing asked the lens is the scene's own, written back exactly and then left alone: it
// costs nothing per frame. The lens follows what is asked with no easing of its own, so it is at rest
// the moment its knobs are.

import type { SceneQuality } from './cost';

/** The slice of a three.js `PerspectiveCamera` the lens drives. */
export interface LensCamera {
  fov: number;
  filmOffset: number;
  aspect: number;
  getFilmWidth(): number;
  updateProjectionMatrix(): void;
}

/** How far the lens answers at a full knob: degrees it opens by and closes by, frame widths it slides by. */
export interface LensSwing { wideDeg: number; narrowDeg: number; shiftFrac: number }

/** A small screen held close takes a big lens swing badly, so the low preset answers more gently. */
const SWING: Readonly<Record<SceneQuality, LensSwing>> = Object.freeze({
  low: { wideDeg: 14, narrowDeg: 10, shiftFrac: 0.08 },
  mid: { wideDeg: 20, narrowDeg: 14, shiftFrac: 0.12 },
  high: { wideDeg: 20, narrowDeg: 14, shiftFrac: 0.12 },
});
export const lensSwing = (quality: SceneQuality): LensSwing => SWING[quality];

/** One module's hold on the lens: what it asks (each −1 … 1; 0 = the scene's own), until it lets go. */
export interface LensClaim {
  set(width: number, shift: number): void;
  release(): void;
}

export interface LensHandle {
  claim(): LensClaim;
}

const DEG_TO_RAD = Math.PI / 180;
const signed = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(-1, x)) : 0);

export function createLensHandle(camera: LensCamera | null, swing: () => LensSwing): LensHandle {
  const asking: { width: number; shift: number }[] = [];
  /** The lens as the scene set it, read when it becomes ours. */
  let restFov = 0;
  let restFilmOffset = 0;
  let held = false;
  /** The frame's shape the slide was last measured against: a resize measures it again. */
  let aspect = 0;

  const apply = () => {
    if (!camera) return;
    let width = 0;
    let shift = 0;
    for (let i = 0; i < asking.length; i += 1) {
      if (Math.abs(asking[i].width) > Math.abs(width)) width = asking[i].width;
      if (Math.abs(asking[i].shift) > Math.abs(shift)) shift = asking[i].shift;
    }
    if (width === 0 && shift === 0) {
      if (!held) return;
      held = false;
      camera.fov = restFov;
      camera.filmOffset = restFilmOffset;
      camera.updateProjectionMatrix();
      return;
    }
    if (!held) {
      held = true;
      restFov = camera.fov;
      restFilmOffset = camera.filmOffset;
    }
    const { wideDeg, narrowDeg, shiftFrac } = swing();
    aspect = camera.aspect;
    const fov = restFov + width * (width >= 0 ? wideDeg : narrowDeg);
    camera.fov = fov;
    // The frame follows the side: a shift to the right slides the picture right, so the lens's window
    // on the world moves the other way. A share of the frame's width, the same on every aspect: the
    // film's own millimetres would throw a portrait frame off the screen.
    camera.filmOffset = restFilmOffset - shift * shiftFrac * camera.getFilmWidth() * camera.aspect * 2 * Math.tan(fov * DEG_TO_RAD * 0.5);
    camera.updateProjectionMatrix();
  };

  return {
    claim() {
      const own = { width: 0, shift: 0 };
      asking.push(own);
      return {
        set(width, shift) {
          const nextWidth = signed(width);
          const nextShift = signed(shift);
          if (own.width === nextWidth && own.shift === nextShift && !(held && camera && camera.aspect !== aspect)) return;
          own.width = nextWidth;
          own.shift = nextShift;
          apply();
        },
        release() {
          const at = asking.indexOf(own);
          if (at < 0) return;
          asking.splice(at, 1);
          apply();
        },
      };
    },
  };
}
