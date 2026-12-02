// The voice's one Ring (the scope ring around the World), as the visual modules and the look share
// it. A Ring module draws it while its World dimension is on show: it claims the Ring and sets its
// shape and colour; with no claim holding it, a voice that runs a rack shows no Ring. The look only
// lends the colour a Ring without its own draws in (the Panel's primary). A voice with no rack record
// (an Orbiter from before racks) keeps the Ring every World always drew.

/** What the handle drives: the voice's `RingOscilloscope`. */
export interface RingTarget {
  setEnabled(on: boolean): void;
  setCustomColor(color: string | null): void;
  setAmplitudeMultiplier(value: number): void;
  setRadiusMultiplier(value: number): void;
  setTiltDeg(value: number): void;
}

/** The Ring as one module asks it drawn. `color` null: the look's. */
export interface RingShape {
  amplitude: number;
  radius: number;
  tilt: number;
  color: string | null;
}

/** One module's hold on the Ring: what it asks, until it lets go. */
export interface RingClaim {
  set(shape: Readonly<RingShape>): void;
  /** It draws nothing now (its dimension is not on show); it may set again. */
  clear(): void;
  release(): void;
}

export interface RingHandle {
  claim(): RingClaim;
  /** The colour a Ring without its own draws in: the look's. */
  setThemeColor(color: string | null): void;
  /** The voice runs a rack record: the Ring shows only while a module holds it. Off: the Ring every World drew. */
  setManaged(managed: boolean): void;
}

/** The Ring as every World drew it before racks. */
const UNMANAGED: Readonly<RingShape> = Object.freeze({ amplitude: 1, radius: 1, tilt: 15, color: null });

export function createRingHandle(ring: RingTarget | null): RingHandle {
  /** The claims that ask for a shape now, the latest last: it draws. */
  const asking: { shape: RingShape }[] = [];
  let theme: string | null = null;
  let managed = false;
  /** What the Ring was last told, so a frame that changes nothing costs nothing. */
  const told: RingShape & { on: boolean | null } = { on: null, amplitude: NaN, radius: NaN, tilt: NaN, color: null };
  let toldColor: string | null | undefined;

  const apply = () => {
    if (!ring) return;
    const shape = asking.length ? asking[asking.length - 1].shape : managed ? null : UNMANAGED;
    const on = shape !== null;
    if (told.on !== on) {
      told.on = on;
      ring.setEnabled(on);
    }
    if (!shape) return;
    if (told.amplitude !== shape.amplitude) ring.setAmplitudeMultiplier(told.amplitude = shape.amplitude);
    if (told.radius !== shape.radius) ring.setRadiusMultiplier(told.radius = shape.radius);
    if (told.tilt !== shape.tilt) ring.setTiltDeg(told.tilt = shape.tilt);
    const color = shape.color ?? theme;
    if (toldColor !== color) ring.setCustomColor(toldColor = color);
  };

  return {
    claim() {
      const own = { shape: { ...UNMANAGED } };
      const drop = () => {
        const at = asking.indexOf(own);
        if (at >= 0) asking.splice(at, 1);
        return at >= 0;
      };
      return {
        set(shape) {
          const { amplitude, radius, tilt, color } = own.shape;
          if (asking[asking.length - 1] === own && amplitude === shape.amplitude && radius === shape.radius && tilt === shape.tilt && color === shape.color) return;
          Object.assign(own.shape, shape);
          if (asking[asking.length - 1] !== own) {
            drop();
            asking.push(own);
          }
          apply();
        },
        clear() {
          if (drop()) apply();
        },
        release() {
          if (drop()) apply();
        },
      };
    },
    setThemeColor(color) {
      if (theme === color) return;
      theme = color;
      apply();
    },
    setManaged(next) {
      if (managed === next) return;
      managed = next;
      apply();
    },
  };
}
