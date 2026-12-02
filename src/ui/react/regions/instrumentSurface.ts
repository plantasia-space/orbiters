/**
 * @file src/ui/react/regions/instrumentSurface.ts
 * @description What the instrument's surface (the panel the waveform used to own) shows for a
 * dimension, from its chain: nothing without an instrument, the waveform for a track instrument (the
 * Audio player, Granular), the piano roll for a `notes` instrument, and beside it, as tabs, every module's own surface (a group
 * that names one in its manifest: Steps, the Arpeggiator's keys and grid; the Sampler's instrument
 * list), in chain order. The piano
 * roll leads: its clip plays through whatever follows. Keys still opens with `?surface=keys`.
 */
import type { EngineModuleSlot } from '../engine/engineTypes';
import { SURFACE_EDITORS, type ModuleManifest, type SurfaceEditor } from '../../../audio/modules/schema';

export type InstrumentSurfaceKind = 'waveform' | 'pianoRoll' | 'keys' | 'sampleInstrument' | SurfaceEditor;

/** The query flag that shows Keys whatever the chain holds (`?surface=keys`), for a preview. */
export const SURFACE_PARAM = 'surface';

/** A catalog lookup narrowed to what the rule reads. */
export type ManifestLookup = (moduleId: string) => Pick<ModuleManifest, 'kind' | 'plays' | 'groups' | 'assets'> | undefined;

/** The surface a module's manifest names, whatever its kind, or null. */
const surfaceOf = (manifest: ReturnType<ManifestLookup>): SurfaceEditor | null =>
  manifest?.groups?.find((group) => group.surface)?.surface ?? null;
/** A module that plays a sample instrument (the Sampler) picks it on its own surface. */
const picksInstrument = (manifest: ReturnType<ManifestLookup>) =>
  !!manifest?.assets?.some((asset) => asset.kind === 'sampleInstrument');
/** The editor a generator's pattern takes the surface with, or null. */
const editorOf = (manifest: ReturnType<ManifestLookup>): SurfaceEditor | null =>
  (manifest?.kind === 'generator' ? surfaceOf(manifest) : null);
const editsPattern = (manifest: ReturnType<ManifestLookup>) => editorOf(manifest) !== null;

/** The generator slot whose editor takes the surface, or null. */
export function surfaceGenerator(slots: readonly EngineModuleSlot[] | undefined, lookup: ManifestLookup): EngineModuleSlot | null {
  return (slots ?? []).find((slot) => editsPattern(lookup(slot.moduleId))) ?? null;
}

/** One tab of the instrument's surface: what it shows, and the module whose surface it is. */
export interface SurfaceTab {
  kind: InstrumentSurfaceKind;
  /** The module that owns it; null for the piano roll and the waveform (the dimension's). */
  slotId: string | null;
}

/**
 * Every surface a dimension's chain offers, the one it opens on first. None without an instrument: a
 * dimension that only processes audio, or only makes notes with nothing to play them, has no surface
 * (and no Playback panel), except Latent Space, whose voices can play in other dimensions. With one: the piano roll for a notes instrument (its clip plays through
 * whatever follows) and Keys after it, then each module's own surface in chain order (a Sampler's is its instrument
 * list); a track instrument with none of those keeps the waveform.
 */
export function surfacesFor(slots: readonly EngineModuleSlot[] | undefined, lookup: ManifestLookup): SurfaceTab[] {
  const chain = slots ?? [];
  const instruments = chain.map((slot) => lookup(slot.moduleId)).filter((manifest) => manifest?.kind === 'instrument');
  // Latent Space alone still has its surface: its voices can play in other dimensions.
  if (!instruments.length) {
    return chain.filter((slot) => surfaceOf(lookup(slot.moduleId)) === 'latent').map((slot) => ({ kind: 'latent', slotId: slot.slotId }));
  }
  const tabs: SurfaceTab[] = [];
  if (instruments.some((manifest) => manifest?.plays === 'notes')) tabs.push({ kind: 'pianoRoll', slotId: null }, { kind: 'keys', slotId: null });
  for (const slot of chain) {
    const manifest = lookup(slot.moduleId);
    const surface = surfaceOf(manifest);
    if (surface) tabs.push({ kind: surface, slotId: slot.slotId });
    else if (picksInstrument(manifest)) tabs.push({ kind: 'sampleInstrument', slotId: slot.slotId });
  }
  return tabs.length ? tabs : [{ kind: 'waveform', slotId: null }];
}

/** The surface a dimension's chain opens on, or null when it offers none (no instrument). */
export function surfaceFor(slots: readonly EngineModuleSlot[] | undefined, lookup: ManifestLookup): InstrumentSurfaceKind | null {
  return surfacesFor(slots, lookup)[0]?.kind ?? null;
}

/** The surface the URL asks for, or null to follow the chain. */
export function surfaceOverride(search: string): InstrumentSurfaceKind | null {
  try {
    const value = new URLSearchParams(search).get(SURFACE_PARAM);
    return value === 'keys' || value === 'pianoRoll' || value === 'waveform' || (SURFACE_EDITORS as readonly string[]).includes(value ?? '') ? value as InstrumentSurfaceKind : null;
  } catch {
    return null;
  }
}
