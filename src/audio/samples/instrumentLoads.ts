/**
 * Where each Sampler slot's instrument is on this device: loading (how far), ready, or failed (why),
 * and once ready what a screen draws (the instrument's zones and their peaks). Kept per head
 * dimension and slot by the voice's note heads; read by the panel, the screen and the picker.
 * Display only: the rack says which instrument, this says whether it has arrived here.
 */
import type { LibraryInstrument, ZonePeaks } from './sampleLibrary';

export type InstrumentLoad =
  | { state: 'loading'; ref: string; progress: number }
  | { state: 'ready'; ref: string }
  | { state: 'failed'; ref: string; note: string };

export interface InstrumentHeld {
  ref: string;
  entry: LibraryInstrument;
  peaks: readonly ZonePeaks[];
}

interface Entry { load: InstrumentLoad; held: InstrumentHeld | null; retry: (() => void) | null }

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

const keyOf = (dimensionId: string, slotId: string) => `${dimensionId}/${slotId}`;

export function setInstrumentLoad(dimensionId: string, slotId: string, load: InstrumentLoad, retry?: () => void): void {
  const key = keyOf(dimensionId, slotId);
  const was = entries.get(key);
  entries.set(key, { load, held: was?.held ?? null, retry: retry ?? was?.retry ?? null });
  changed();
}

export function setInstrumentHeld(dimensionId: string, slotId: string, held: InstrumentHeld): void {
  const key = keyOf(dimensionId, slotId);
  const was = entries.get(key);
  entries.set(key, { load: was?.load ?? { state: 'ready', ref: held.ref }, held, retry: was?.retry ?? null });
  changed();
}

export function clearInstrumentLoad(dimensionId: string, slotId: string): void {
  if (entries.delete(keyOf(dimensionId, slotId))) changed();
}

export const instrumentLoad = (dimensionId: string, slotId: string): InstrumentLoad | null => entries.get(keyOf(dimensionId, slotId))?.load ?? null;
export const instrumentHeld = (dimensionId: string, slotId: string): InstrumentHeld | null => entries.get(keyOf(dimensionId, slotId))?.held ?? null;
export const retryInstrument = (dimensionId: string, slotId: string): void => entries.get(keyOf(dimensionId, slotId))?.retry?.();

export function onInstrumentLoads(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
