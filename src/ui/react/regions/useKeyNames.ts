/**
 * @file src/ui/react/regions/useKeyNames.ts
 * @description What the keys a dimension's slot sends are called, for every surface that shows one
 * (the Drum Sequencer's voices, the piano roll, Keys): `keyNamer` over the voice's chain, worked out
 * once for all 128 keys and again only when what they depend on changes (the slots from the source to
 * the instrument, the Orbiter's tonality): a value moving anywhere else renames nothing. Also the keys
 * that reach a kit's sounds, for the piano roll's Fold.
 */
import { useMemo, useRef, useSyncExternalStore } from 'react';
import { useEngineDeck, useEngineModules } from '../engine/EngineContext';
import type { EngineModules } from '../engine/engineTypes';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { keyNamer, keyNamingKey, type KeyLabel, type KeyNamer } from '../../../audio/notes/keyNames';
import { useSourceTonality, type ScreenSource } from './screenFeeds';
import { librariesVersion, onLibraries } from '../../../audio/samples/sampleLibrary';

const lookup = (moduleId: string) => MODULE_CATALOG.get(moduleId) ?? undefined;
const NO_KEYS: readonly number[] = Object.freeze([]);
const NO_CHAIN: readonly never[] = Object.freeze([]);

/**
 * The names of the keys `from` sends in `dimensionId` (null: notes entering at the head, the piano
 * roll's clip, Keys, MIDI in), and the keys that land on a kit's sounds (none before a pitched one).
 */
export function useKeyNames(dimensionId: string | undefined, from: string | null): { name: KeyNamer; kitKeys: readonly number[] } {
  return useSourceKeyNames(useEngineModules(), useEngineDeck(), dimensionId, from);
}

/** The chains and tonality the names read: the voice's, or a standalone chain's (the module frame). */
export type KeyNamesSource = Pick<EngineModules, 'subscribe' | 'getChains'>;

/** As `useKeyNames`, over a given chain source and deck. */
export function useSourceKeyNames(modules: KeyNamesSource, deck: ScreenSource['deck'], dimensionId: string | undefined, from: string | null): { name: KeyNamer; kitKeys: readonly number[] } {
  const chains = useSyncExternalStore(modules.subscribe, modules.getChains);
  const chain = (dimensionId && chains[dimensionId]) || NO_CHAIN;
  const tonality = useSourceTonality(true, deck);
  // A sample library arriving names a kit's keys (a Sampler reads them from its instrument).
  const libraries = useSyncExternalStore(onLibraries, librariesVersion);
  // The chain is rebuilt whenever any value of the voice moves (an axis, every frame): the names
  // follow only what they depend on, read from the latest chain.
  const latest = useRef(chain);
  latest.current = chain;
  const depends = keyNamingKey(chain, from, lookup);
  return useMemo(() => {
    const namer = keyNamer(latest.current, from, lookup, { tonality });
    const labels: readonly KeyLabel[] = Array.from({ length: 128 }, (_, key) => namer(key));
    const kitKeys = labels.flatMap((label, key) => (label.kind === 'kit' && !label.silent ? [key] : []));
    const name: KeyNamer = (key) => labels[Math.max(0, Math.min(127, Math.round(key)))];
    return { name, kitKeys: kitKeys.length ? kitKeys : NO_KEYS };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `depends` stands for the part of the chain the names read
  }, [depends, from, tonality, libraries]);
}

/**
 * For a surface whose notes enter at the head (the piano roll's clip, Keys): the names of a kit's keys
 * (null for every other key, which keeps the surface's own note name: a row of a piano roll is the
 * key it sends), and those keys, for the piano roll's Fold. Before a pitched instrument, none.
 */
export function useKitNames(dimensionId: string | undefined): { keyNames?: (key: number) => KeyLabel | null; kitKeys?: readonly number[] } {
  const { name, kitKeys } = useKeyNames(dimensionId, null);
  return useMemo(() => (kitKeys.length
    ? { keyNames: (key: number) => { const label = name(key); return label.kind === 'kit' && !label.silent ? label : null; }, kitKeys }
    : {}), [name, kitKeys]);
}
