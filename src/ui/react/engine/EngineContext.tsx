/**
 * @file src/ui/react/engine/EngineContext.tsx
 * @description The React `EngineContext` — the injected engine boundary every
 * orbiters React control reads through (strategy §3).
 *
 * Component code imports `useEngine()` / `useEngineParams()` / `useEngineMidi()`
 * from here and NOTHING else for engine access — no `Main.ts`, no `window.*`.
 * The value is built once at the mount boundary by `createEngineContext` and
 * supplied via {@link EngineProvider}.
 */
import { createContext, useContext, type ReactNode } from 'react';
import type { EngineContextValue, EngineParams, EngineMidi, EngineDims, EnginePanels, EngineWaveform, EngineWaveformData, EngineTransport, EngineSync, EngineLfo, EngineSensors, EngineConnection, EngineLevels, EngineInfo, EngineModules, EngineDeck, EngineTile, EngineSnapshots, EngineCamera,
  EngineLook, EngineGrains, EngineScene, EngineViewport } from './engineTypes';

const EngineContext = createContext<EngineContextValue | null>(null);

export interface EngineProviderProps {
  value: EngineContextValue;
  children?: ReactNode;
}

/** Inject the engine boundary at the React root (one per mounted shell). */
export function EngineProvider({ value, children }: EngineProviderProps) {
  return <EngineContext.Provider value={value}>{children}</EngineContext.Provider>;
}

/** The whole engine boundary. Throws if used outside an {@link EngineProvider}. */
export function useEngine(): EngineContextValue {
  const ctx = useContext(EngineContext);
  if (ctx === null) {
    throw new Error('useEngine must be used within an <EngineProvider>. The orbiters React UI is a boundary — there is no global engine fallback.');
  }
  return ctx;
}

/** The `params` read-model (ParameterManager facade). */
export function useEngineParams(): EngineParams {
  return useEngine().params;
}

/** The `midi` read-model (MIDIController facade). */
export function useEngineMidi(): EngineMidi {
  return useEngine().midi;
}

/** This UI tree's voice id ('v1'…/orbiter id in multi; null in single-orbiter). Used to scope
 *  per-tile DOM ids (e.g. MIDI-learn target ids) so identical controls across tiles don't collide. */
export function useEngineVoiceId(): string | null {
  return useEngine().voiceId;
}

/** The `dims` read-model (active dimension + switch). */
export function useEngineDims(): EngineDims {
  return useEngine().dims;
}

/** The `panels` read-model (active interaction panel + activate). */
export function useEnginePanels(): EnginePanels {
  return useEngine().panels;
}

/** The `waveform` read-model (Peaks view mount + loop chrome facade). */
export function useEngineWaveform(): EngineWaveform {
  return useEngine().waveform;
}

/** The `waveformData` surface (url/duration/position/seek/loop in seconds) the kit binds to. */
export function useEngineWaveformData(): EngineWaveformData {
  return useEngine().waveformData;
}

/** Nullable read of `waveformData` — returns `null` (rather than throwing) when rendered OUTSIDE an
 *  `<EngineProvider>`. For callers that must degrade gracefully off-engine (e.g. the numeric-keypad
 *  adapter deriving optional grid presets, or a `Parameterized*` control rendered in isolation). */
export function useEngineWaveformDataOptional(): EngineWaveformData | null {
  return useContext(EngineContext)?.waveformData ?? null;
}

/** The `transport` read-model (TransportControl play/stop/toggle facade). */
export function useEngineTransport(): EngineTransport {
  return useEngine().transport;
}

/** The `sync` read-model (tempo-sync engine enable toggle facade). */
export function useEngineSync(): EngineSync {
  return useEngine().sync;
}

/** The `lfo` read-model: the voice's LFO bank and what each World axis reads. */
export function useEngineLfo(): EngineLfo {
  return useEngine().lfo;
}

/** Nullable read of `lfo`, for the keypad adapter off-engine (see {@link useEngineWaveformDataOptional}). */
export function useEngineLfoOptional(): EngineLfo | null {
  return useContext(EngineContext)?.lfo ?? null;
}

/** The `sensors` read-model (per-axis device-motion enable + calibrate facade). */
export function useEngineSensors(): EngineSensors {
  return useEngine().sensors;
}

/** The `connection` read-model (WebRTC device-pairing state + connect modal facade). */
export function useEngineConnection(): EngineConnection {
  return useEngine().connection;
}


/** The `levels` read-model (per-frame signal level at each user gain stage, for metering). */
export function useEngineLevels(): EngineLevels {
  return useEngine().levels;
}

/** The `info` read-model (static track/world/orbiter metadata rows facade). */
export function useEngineInfo(): EngineInfo {
  return useEngine().info;
}

/** The `modules` surface (this voice's module chains, run in its audio engine). */
export function useEngineModules(): EngineModules {
  return useEngine().modules;
}

/** The `deck` surface (this voice's player settings: launch grid, warp, tempo, downbeat, meter). */
export function useEngineDeck(): EngineDeck {
  return useEngine().deck;
}

/** The `snapshots` surface (this voice's play state as snapshots, and the slots it keeps them in). */
export function useEngineSnapshots(): EngineSnapshots {
  return useEngine().snapshots;
}

/** The `tile` surface (this voice's place in the realm: primary, selected, its on-screen cell). */
export function useEngineTile(): EngineTile {
  return useEngine().tile;
}

/** The `camera` surface (what this voice's camera orbits). */
export function useEngineCamera(): EngineCamera {
  return useEngine().camera;
}

/** The `look` surface (what this voice shows of its Orbiter's look; the Studio drives it). */
export function useEngineLook(): EngineLook {
  return useEngine().look;
}

/** The `grains` surface (this voice's grain engine, as the waveform draws it). */
export function useEngineGrains(): EngineGrains {
  return useEngine().grains;
}

/** The `viewport` surface (the scene's canvas box: side inset + re-fit). */
export function useEngineViewport(): EngineViewport {
  return useEngine().viewport;
}

/** The `scene` surface (the voice's 3D scene, as the Studio's Scene previews read it). */
export function useEngineScene(): EngineScene {
  return useEngine().scene;
}
