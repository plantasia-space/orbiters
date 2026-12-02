// A voice's visual modules: each dimension's visual rack, mounted while a slot is on, at the cost the
// resolver allows, and disposed when it goes (visual_design_standard.md, "Runtime rules"). One render
// callback on the scene's clock drives them all while any is mounted; no RAF of its own, nothing
// allocated per frame. An effect that throws is taken down at the seam and the audio never hears of it.
//
// What a module shows is one equation: `amount × (1 − react + react × level) × gate`. `level` is its
// Input's (the World's group, the Moon's or the Star: one analysis per group, shared, alive only while
// a mounted module reads it); `gate` the transport, eased, or 1 for a slot that shows while stopped. The
// frame carries everything but the Amount as `presence`. A linked module (one that draws its
// instrument's own events) has no Input: its presence is its instrument's Dry/wet and bypass, gated.
// Its knobs arrive from the voice's axes like a sound slot's (`setParam`).

import { VISUAL_INPUTS, type VisualInput } from '../../rack/constants';
import type { ParamValues } from '../../rack/types';
import { SCENE_CATALOG, sceneValues, type SceneCatalog } from './catalog';
import { sceneMounts, type SceneCost, type SceneQuality } from './cost';
import type { SceneAudio, SceneCanvas, SceneEffect, SceneFrame, SceneGrain, SceneGrains, SceneModuleDefinition } from './types';
import type { SceneBody } from './bodyCanvas';

/** The scene's one clock: the object is reused every frame. */
export interface SceneClock { nowSec: number; dtSec: number }
/** One timed frame in a while: what its callbacks and its draw took, and what it drew. */
export interface DrawProbe {
  everyMs: number;
  onDraw(workMs: number, calls: number, triangles: number): void;
}
export interface SceneFrames {
  addRenderCallback(callback: (clock: SceneClock) => void): void;
  removeRenderCallback(callback: (clock: SceneClock) => void): void;
  /** Absent where the voice does not own its loop: the work is not timed there. */
  setDrawProbe?(probe: DrawProbe | null): void;
}

/** A linked module's instrument as the voice runs it: its merged params (driven values included) and its bypass (0…1). */
export interface SceneDevice { params?: Readonly<ParamValues>; bypass?: number }
/** A level probe: a peak (or a peak per side), linear. */
export interface SceneLevelTap { read(): number | readonly number[] | null; dispose(): void }

/** Where a linked module reads its instrument: the dimension's running chain. */
export interface SceneSource {
  device(slotId: string): SceneDevice | undefined;
  /** The grains the instrument is born with; absent when the voice has none to give. */
  grainTap?(slotId: string): SceneGrainTap | null;
}
/** A grain probe: the grains born since the last read. */
export interface SceneGrainTap { read(): SceneGrains | null; dispose(): void }

/** A visual slot as the rack holds it, for the runtime. */
export interface SceneSlot {
  slotId: string;
  on: boolean;
  moduleId: string;
  moduleVersion: string | null;
  params: ParamValues;
  /** The sound it reacts to; absent, none. */
  input?: VisualInput;
  /** How much the input's level moves what shows, 0 … 100; absent, 0. */
  react?: number;
  /** It shows while nothing plays. */
  stopped?: boolean;
  /** A linked module's instrument (its sound slot id). */
  link?: string;
}

export interface SceneRuntimeHost {
  frames: SceneFrames;
  /** One canvas per body: a visual module draws on its dimension's body. */
  canvases: Readonly<Record<SceneBody, SceneCanvas & { sync?(nowSec: number): void }>>;
  cost(): SceneCost;
  /** The transport runs: at rest a module shows nothing, unless its slot shows while stopped. */
  playing(): boolean;
  /**
   * The voice's analysis of one body group, left and right: asked when the first mounted module reads
   * that Input, disposed when the last one stops. Absent (or null): the Input reads silence.
   */
  input?(source: VisualInput): SceneLevelTap | null;
  /** Whether a dimension is the one on show (its body's picked one). Absent: every dimension is. */
  showing?(dimensionId: string): boolean;
  catalog?: SceneCatalog;
}

/** The most visual modules a voice mounts, first come in rack order. */
export const MAX_MOUNTED = 6;

/** The gate eases in faster than it leaves, so a tail lingers (seconds to ~63 %). */
const RISE_SEC = 0.12;
const FALL_SEC = 0.4;
/** An Input's level: a peak, eased with a longer tail. */
const LEVEL_RISE_SEC = 0.05;
const LEVEL_FALL_SEC = 0.6;
/** A peak this high reads as full level. */
const LEVEL_FULL = 0.5;

interface Mounted {
  key: string;
  dimensionId: string;
  body: SceneBody;
  slot: SceneSlot;
  definition: SceneModuleDefinition;
  quality: SceneQuality;
  effect: SceneEffect;
  /** Its knobs as they run: defaults, then the rack's, then what the axes drive. */
  params: ParamValues;
  source: SceneSource;
  grainTap: SceneGrainTap | null;
  /** The transport's gate (and, linked, its instrument's share), eased. */
  gate: number;
}

/** One body group's analysis while a mounted module reads it. */
interface Heard extends SceneAudio { tap: SceneLevelTap | null }

const NO_PARAMS: Readonly<ParamValues> = Object.freeze({});
const NO_GRAINS: readonly SceneGrain[] = Object.freeze([]);
const SILENCE: Readonly<SceneAudio> = Object.freeze({ level: 0, left: 0, right: 0 });
const keyOf = (dimensionId: string, slotId: string) => `${dimensionId}\u0000${slotId}`;
const ease = (from: number, to: number, dtSec: number, rise: number, fall: number) =>
  from + (to - from) * (1 - Math.exp(-dtSec / (to > from ? rise : fall)));
const unit = (x: number) => (x > 0 ? (x < 1 ? x : 1) : 0);
/** How much a slot's Input moves it, 0 … 1: nothing without an Input. */
const reactOf = (slot: SceneSlot) => (slot.input ? unit((slot.react ?? 0) / 100) : 0);

export function createSceneRuntime(host: SceneRuntimeHost) {
  const catalog = host.catalog ?? SCENE_CATALOG;
  const wanted = new Map<string, { slots: readonly SceneSlot[]; source: SceneSource; body: SceneBody }>();
  // The canvases of the bodies with a mounted effect: only those are located each frame.
  let syncing: (SceneCanvas & { sync?(nowSec: number): void })[] = [];
  const mounted = new Map<string, Mounted>();
  /** The same entries as a plain list, for the frame loop: iterating a Map allocates. */
  let running: Mounted[] = [];
  /** The Inputs a mounted module reads now, and the same as a list for the frame loop. */
  const heard = new Map<VisualInput, Heard>();
  let hearing: Heard[] = [];
  /** Effects that threw, by slot and module: not mounted again until the cost changes. */
  const broken = new Set<string>();
  let cost = host.cost();
  let looping = false;
  let disposed = false;
  const frame: SceneFrame = { nowSec: 0, dtSec: 0, presence: 0, showing: true, audio: SILENCE, grains: NO_GRAINS, audioNowSec: 0, scene: {}, device: {} };

  /** An analysis per Input a mounted module reads (React above 0), and none for the others. */
  const listen = () => {
    for (const source of VISUAL_INPUTS) {
      const needed = running.some((entry) => entry.slot.input === source && reactOf(entry.slot) > 0);
      const held = heard.get(source);
      if (needed && !held) {
        let tap: SceneLevelTap | null = null;
        try { tap = host.input?.(source) ?? null; } catch { /* an analysis never breaks the scene */ }
        heard.set(source, { tap, level: 0, left: 0, right: 0 });
      } else if (!needed && held) {
        heard.delete(source);
        try { held.tap?.dispose(); } catch { /* the tap is the voice's */ }
      }
    }
    hearing = [...heard.values()];
  };

  const rebuild = () => {
    running = [...mounted.values()];
    syncing = [...new Set(running.map((entry) => host.canvases[entry.body]))];
    listen();
  };

  const unmount = (key: string) => {
    const entry = mounted.get(key);
    if (!entry) return;
    mounted.delete(key);
    try { entry.effect.dispose(); } catch (error) { console.warn('[scene] dispose failed', error); }
    try { entry.grainTap?.dispose(); } catch { /* the tap is the voice's */ }
  };

  /** An effect was taken down in this frame: a module that waited for room may mount after it. */
  let freed = false;
  const fail = (key: string, moduleId: string, error: unknown) => {
    console.warn(`[scene] ${moduleId} stopped`, error);
    broken.add(`${key}\u0000${moduleId}`);
    unmount(key);
    rebuild();
    freed = true;
  };

  function tick(clock: SceneClock) {
    const playing = host.playing();
    const { dtSec } = clock;
    for (let i = 0; i < syncing.length; i += 1) syncing[i].sync?.(clock.nowSec);
    // Each Input is read once a frame, whoever listens.
    for (let i = 0; i < hearing.length; i += 1) {
      const input = hearing[i];
      let reading: number | readonly number[] | null = null;
      try { reading = input.tap?.read() ?? null; } catch { /* an analysis never breaks the scene */ }
      const sided = Array.isArray(reading) && reading.length === 2;
      const left = sided ? (reading as readonly number[])[0] : typeof reading === 'number' ? reading : 0;
      const right = sided ? (reading as readonly number[])[1] : left;
      input.left = ease(input.left, unit(left / LEVEL_FULL), dtSec, LEVEL_RISE_SEC, LEVEL_FALL_SEC);
      input.right = ease(input.right, unit(right / LEVEL_FULL), dtSec, LEVEL_RISE_SEC, LEVEL_FALL_SEC);
      input.level = ease(input.level, unit(Math.max(left, right) / LEVEL_FULL), dtSec, LEVEL_RISE_SEC, LEVEL_FALL_SEC);
    }
    frame.nowSec = clock.nowSec;
    frame.dtSec = dtSec;
    // Backwards: an effect that throws leaves the list.
    for (let i = running.length - 1; i >= 0; i -= 1) {
      const entry = running[i];
      const { slot } = entry;
      let gate = slot.stopped || playing ? 1 : 0;
      frame.grains = NO_GRAINS;
      frame.audioNowSec = 0;
      frame.device = NO_PARAMS;
      frame.audio = SILENCE;
      if (entry.definition.manifest.link) {
        // A linked module shows as its instrument sounds: its Dry/wet and its bypass.
        const device = slot.link ? entry.source.device(slot.link) : undefined;
        const mix = device?.params?.mix;
        gate *= device ? (typeof mix === 'number' ? unit(mix / 100) : 1) * (1 - unit(device.bypass ?? 0)) : 0;
        frame.device = device?.params ?? NO_PARAMS;
        if (entry.grainTap) {
          let born: SceneGrains | null = null;
          try { born = entry.grainTap.read(); } catch { /* a tap never breaks the scene */ }
          // Stopped, no grain is shown: the transport gates the picture like presence does.
          if (born && playing) {
            frame.grains = born.grains;
            frame.audioNowSec = born.nowSec;
          }
        }
      }
      entry.gate = ease(entry.gate, gate, dtSec, RISE_SEC, FALL_SEC);
      const react = reactOf(slot);
      const audio = react > 0 ? heard.get(slot.input!) : undefined;
      if (audio) frame.audio = audio;
      frame.presence = entry.gate * (1 - react + react * frame.audio.level);
      frame.scene = entry.params;
      frame.showing = host.showing ? host.showing(entry.dimensionId) : true;
      try {
        entry.effect.update(frame);
      } catch (error) {
        fail(entry.key, entry.definition.manifest.id, error);
      }
    }
    if (freed) {
      freed = false;
      reconcileAll();
    }
    if (running.length === 0) stopLoop();
  }

  function startLoop() {
    if (looping || disposed) return;
    looping = true;
    host.frames.addRenderCallback(tick);
  }
  function stopLoop() {
    if (!looping) return;
    looping = false;
    host.frames.removeRenderCallback(tick);
  }

  /** What should run for a dimension, mounted or taken down to match. */
  function reconcile(dimensionId: string) {
    const entry = wanted.get(dimensionId);
    const keep = new Set<string>();
    let others = 0;
    for (const item of mounted.values()) if (item.dimensionId !== dimensionId) others += 1;
    for (const slot of entry?.slots ?? []) {
      const key = keyOf(dimensionId, slot.slotId);
      const definition = slot.on ? catalog.resolve(slot.moduleId, slot.moduleVersion) : null;
      if (!definition || !sceneMounts(cost, definition.manifest.group) || broken.has(`${key}\u0000${definition.manifest.id}`)) continue;
      // A linked module without its instrument draws nothing: it is not mounted.
      if (definition.manifest.link && !(slot.link && entry!.source.device(slot.link))) continue;
      if (others + keep.size >= MAX_MOUNTED) break;
      keep.add(key);
      const params = sceneValues(definition, slot.params);
      const current = mounted.get(key);
      if (current && current.definition === definition && current.source === entry!.source && current.quality === cost.quality && current.body === entry!.body
        && current.slot.link === slot.link) {
        current.params = params;
        current.slot = slot;
        continue;
      }
      unmount(key);
      let effect: SceneEffect;
      try {
        effect = definition.create(host.canvases[entry!.body], cost.quality);
      } catch (error) {
        fail(key, definition.manifest.id, error);
        keep.delete(key);
        continue;
      }
      const grainTap = definition.manifest.link === 'grains' && slot.link ? entry!.source.grainTap?.(slot.link) ?? null : null;
      mounted.set(key, {
        key, dimensionId, body: entry!.body, slot, definition, quality: cost.quality, effect, params, source: entry!.source, grainTap,
        gate: current?.gate ?? 0,
      });
    }
    for (const [key, item] of mounted) if (item.dimensionId === dimensionId && !keep.has(key)) unmount(key);
    rebuild();
    if (mounted.size > 0) startLoop();
    else stopLoop();
  }

  /** Every dimension again, in the order they were handed: the budget goes to the first in that order. */
  function reconcileAll() {
    for (const dimensionId of [...wanted.keys()]) reconcile(dimensionId);
  }

  return {
    /** A dimension's visual rack, where a linked module reads its instrument, and the body it draws on. */
    setScenes(dimensionId: string, slots: readonly SceneSlot[], source: SceneSource, body: SceneBody = 'world') {
      if (disposed) return;
      const before = mounted.size;
      if (slots.length === 0) wanted.delete(dimensionId);
      else wanted.set(dimensionId, { slots, source, body });
      reconcile(dimensionId);
      // Room freed in a full voice: the modules that waited for it mount now.
      if (before >= MAX_MOUNTED && mounted.size < before) reconcileAll();
    },
    /** One of a visual slot's knobs as an axis drives it. */
    setParam(dimensionId: string, slotId: string, key: string, value: number) {
      const entry = mounted.get(keyOf(dimensionId, slotId));
      if (entry) entry.params[key] = value;
    },
    /** The graphics preset or performance mode changed: mount again what the new cost allows. */
    recost() {
      if (disposed) return;
      cost = host.cost();
      broken.clear();
      // Remounted at the new quality: an effect is handed its quality once, at mount.
      for (const key of [...mounted.keys()]) unmount(key);
      for (const dimensionId of wanted.keys()) reconcile(dimensionId);
      rebuild();
      if (mounted.size === 0) stopLoop();
    },
    /** The cost it mounts at now: the Studio's previews follow it too. */
    cost: () => cost,
    /** The modules drawing now, and how many are switched on in all: past the budget, the rest wait. */
    drawing(): { modules: string[]; on: number } {
      let on = 0;
      for (const entry of wanted.values()) for (const slot of entry.slots) if (slot.on) on += 1;
      return { modules: running.map((entry) => entry.definition.manifest.id), on };
    },
    /** How many effects are mounted (tests, the perf probe). */
    mountedCount: () => mounted.size,
    /** The Inputs analysed now (tests, the perf probe). */
    listening: (): VisualInput[] => [...heard.keys()],
    dispose() {
      disposed = true;
      for (const key of [...mounted.keys()]) unmount(key);
      rebuild();
      wanted.clear();
      stopLoop();
    },
  };
}

export type SceneRuntime = ReturnType<typeof createSceneRuntime>;
