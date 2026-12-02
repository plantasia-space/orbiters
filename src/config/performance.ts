/**
 * @file src/config/performance.ts
 * @description Graphics performance presets and helpers for mapping query params to presets.
 */
/**
 * Graphics performance presets shared across renderer, scene, and UI layers.
 * Each preset keeps the main render loop smooth while exposing knobs that
 * influence GPU cost, texture quality, and monitor refresh cadence.
 */
export type GraphicsPresetKey = 'LOW' | 'MID' | 'HIGH';

export interface GraphicsPreset {
  key: GraphicsPresetKey;
  label: string;
  maxDevicePixelRatio: number;
  antialias: boolean;
  shadowsEnabled: boolean;
  ringHistoryRings: number;
  ringOrbitSegments: number;
  pictureFps: number;
  /** Most frames a second the 3D scene draws; null = every frame the display offers. */
  sceneFps: number | null;
}

export const GRAPHICS_PRESETS: Record<GraphicsPresetKey, GraphicsPreset> = {
  LOW: {
    key: 'LOW',
    label: 'low',
    maxDevicePixelRatio: 1, // Clamp DPR aggressively for fill-rate savings on modest GPUs.
    antialias: false, // Disable MSAA at the renderer level to reduce resolve cost.
    shadowsEnabled: false,
    ringHistoryRings: 20, // Smaller ring pool is sufficient at installation distance.
    ringOrbitSegments: 128, // Halve oscilloscope segments — fewer verts to rewrite + upload each frame.
    pictureFps: 15, // Module screens: the lowest that still reads as motion (see pictureFrame).
    sceneFps: 30, // Half a 60 Hz screen's frames: time back for the audio and the main thread.
  },
  MID: {
    key: 'MID',
    label: 'mid',
    maxDevicePixelRatio: 1.25,
    antialias: true,
    shadowsEnabled: true,
    ringHistoryRings: 40,
    ringOrbitSegments: 256,
    pictureFps: 24,
    sceneFps: null, // A cap between 30 and 60 judders on a 60 Hz screen; 60 drops a 90 Hz one to 45.
  },
  HIGH: {
    key: 'HIGH',
    label: 'high',
    maxDevicePixelRatio: 1.5, // Matches previous default behaviour for visuals.
    antialias: true,
    shadowsEnabled: true,
    ringHistoryRings: 64,
    ringOrbitSegments: 256,
    pictureFps: 30,
    sceneFps: null,
  },
};

const PRESET_ALIAS: Record<string, GraphicsPresetKey> = {
  low: 'LOW',
  LOW: 'LOW',
  mid: 'MID',
  MID: 'MID',
  high: 'HIGH',
  HIGH: 'HIGH',
};

/**
 * Normalises a string value to a known preset key.
 */
export function normalizeGraphicsPresetKey(value: unknown): GraphicsPresetKey | null {
  if (!value) return null;
  const candidate = PRESET_ALIAS[String(value).trim()];
  return candidate ?? null;
}

/**
 * Resolves the active graphics preset using public (?graphics=low|high) and
 * internal (?perf=LOW|MID|HIGH) entry points. The internal override wins.
 */
export function resolveGraphicsPreset(params?: URLSearchParams | string): { key: GraphicsPresetKey; preset: GraphicsPreset; source: string } {
  const search =
    params instanceof URLSearchParams
      ? params
      : new URLSearchParams(typeof params === 'string' ? params : window.location?.search ?? '');

  const override = normalizeGraphicsPresetKey(search.get('perf'));
  if (override && GRAPHICS_PRESETS[override]) {
    return {
      key: override,
      preset: GRAPHICS_PRESETS[override],
      source: 'perf',
    };
  }

  const graphicsParam = normalizeGraphicsPresetKey(search.get('graphics'));
  if (graphicsParam && GRAPHICS_PRESETS[graphicsParam]) {
    return {
      key: graphicsParam,
      preset: GRAPHICS_PRESETS[graphicsParam],
      source: 'graphics',
    };
  }

  return {
    key: 'MID',
    preset: GRAPHICS_PRESETS.MID,
    source: 'default',
  };
}

/**
 * Utility helper for downstream modules that only need the preset object.
 */
export function getGraphicsPresetByKey(key: GraphicsPresetKey): GraphicsPreset {
  return GRAPHICS_PRESETS[key] ?? GRAPHICS_PRESETS.MID;
}

// ---------------------------------------------------------------------------------------------
// The active preset, for what lives outside the app's boot path (the module screens' feeds). The
// app sets it wherever it resolves the profile; until then it is the url's.
let activeGraphicsKey: GraphicsPresetKey | null = null;
const graphicsListeners = new Set<(key: GraphicsPresetKey) => void>();

/**
 * Makes `key` the active preset and tells whoever follows it.
 */
export function setActiveGraphicsPreset(key: unknown): void {
  const next = normalizeGraphicsPresetKey(key);
  if (!next || next === activeGraphicsKey) return;
  activeGraphicsKey = next;
  graphicsListeners.forEach((listener) => listener(next));
}

/** The active preset (the url's until the app sets one). */
export function getActiveGraphicsPreset(): GraphicsPreset {
  if (!activeGraphicsKey) activeGraphicsKey = typeof window === 'undefined' ? 'MID' : resolveGraphicsPreset().key;
  return getGraphicsPresetByKey(activeGraphicsKey);
}

/**
 * Follow the active preset.
 * @returns unsubscribe
 */
export function subscribeGraphicsPreset(listener: (key: GraphicsPresetKey) => void): () => void {
  graphicsListeners.add(listener);
  return () => graphicsListeners.delete(listener);
}

/** Frames a periodic motion needs to read as motion, not a stutter. */
const FRAMES_PER_CYCLE = 8;

/**
 * The module screens' one frame rate, set by the graphics tier and never per module (LOW / MID / HIGH:
 * 15 / 24 / 30 fps): how often a screen's feeds are read and its picture redrawn. `ceilingHz` is the
 * fastest periodic motion a picture draws (fps / 8: 1.9 / 3 / 3.75 Hz). A picture follows a rate up to
 * it and holds there above it, so a faster rate never looks slower (MODULE_DESIGN_STANDARD.md §13).
 */
export function pictureFrame(preset: GraphicsPreset = getActiveGraphicsPreset()): { fps: number; ms: number; ceilingHz: number } {
  const fps = preset.pictureFps;
  return { fps, ms: Math.round(1000 / fps), ceilingHz: fps / FRAMES_PER_CYCLE };
}
