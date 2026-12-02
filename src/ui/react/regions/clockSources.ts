/**
 * @file src/ui/react/regions/clockSources.ts
 * @description The dimensions a generator's Rate can follow (its clock): every other dimension of the
 * Orbiter that leads with something whose notes are known ahead, numbered as the Orbiter numbers them.
 * A Drum Sequencer and a Latent Generator's percussion lead by lane (named as the kit or the model
 * names them); a Latent melody and a Step Sequencer with every note. A
 * generator that follows a clock itself never leads (no chains). The same order as the engine picks
 * (`noteHeads` `sourceOf`). What the Rate menu lists under "From another dimension".
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useEngineModules } from '../engine/EngineContext';
import type { EngineModuleSlot } from '../engine/engineTypes';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { findParam, isDrumsPlayerDefinition } from '../../../audio/modules/schema';
import { keyNamer } from '../../../audio/notes/keyNames';
import { drumPatternOf } from '../../../rack/slotPattern';
import { STEP_SEQUENCER_ID } from '../../../rack/stepPatterns';
import { dimensionNumeral, parseClock, type ClockSource } from '../../../audio/notes/clock';
import { DEFAULT_PATTERN, MAX_VOICES, voiceKey } from '../../../audio/modules/midi-effects/drumSequencer/v1/drums';
import { DRUM_LANES, OWNS_NOTES, kindOf, siblingDimension } from '../../../audio/modules/midi-effects/latentGenerator/v1/loop';
import { DIMENSION_IDS } from '../../../rack/constants';
import { latentReadingsVersion, onLatentReadings } from '../../../audio/models/latentPlayer';
import type { LatentReading, LatentVoiceReading } from '../../../audio/modules/schema';
import { LATENT_GENERATOR_ID } from './latentSpots';
import { slotIsOff } from '../../../audio/modules/power';

const lookup = (moduleId: string) => MODULE_CATALOG.get(moduleId) ?? undefined;

/** What a dimension leads with: the slot, and how (by lane, or every note). Null: nothing leads it. */
function leadIn(chain: readonly EngineModuleSlot[]): { slot: EngineModuleSlot; kind: 'drums' | 'latent' | 'steps' } | null {
  const drums = chain.find((s) => {
    const definition = MODULE_CATALOG.get(s.moduleId);
    return !!definition && isDrumsPlayerDefinition(definition);
  });
  if (drums) return { slot: drums, kind: 'drums' };
  const latent = chain.find((s) => s.moduleId === LATENT_GENERATOR_ID);
  if (latent) return parseClock(latent.params?.clock) ? null : { slot: latent, kind: 'latent' };
  const steps = chain.find((s) => s.moduleId === STEP_SEQUENCER_ID);
  return steps && !parseClock(steps.params?.clock) ? { slot: steps, kind: 'steps' } : null;
}

/** A Drum Sequencer's voices that play in its beats, named as its kit names them. */
function drumLanes(chain: readonly EngineModuleSlot[], slot: EngineModuleSlot) {
  const manifest = MODULE_CATALOG.get(slot.moduleId)?.manifest;
  const pattern = drumPatternOf(slot.pattern) ?? DEFAULT_PATTERN;
  const used = new Set<number>();
  for (const beat of pattern.beats) for (const hit of beat.hits) if (hit[0] < MAX_VOICES) used.add(hit[0]);
  const name = keyNamer(chain, slot.slotId, lookup, {});
  const note = (v: number) => Number(slot.params?.[voiceKey('note', v)] ?? (manifest ? findParam(manifest, voiceKey('note', v))?.default : undefined) ?? NaN);
  return [...used].sort((a, b) => a - b).map((voice) => {
    const label = Number.isFinite(note(voice)) ? name(note(voice)).name : '';
    return { voice, name: label || `Voice ${voice + 1}` };
  });
}

const RANKS = DIMENSION_IDS as readonly string[];
/** A voices model's voices that play in `numeral`, as `reading` routes them. */
const voicesTo = (reading: LatentReading | null | undefined, numeral: string) => reading?.voices?.filter((v) => v.to === numeral) ?? [];

/**
 * The voices a dimension no Drum Sequencer or Latent Generator leads plays of another's voices model:
 * the lowest-numbered sender's (as the engine picks), unless that one follows a clock itself (no chains).
 */
function receivedIn(
  chains: Readonly<Record<string, readonly EngineModuleSlot[]>>, dimension: string, readingOf: (dimension: string) => LatentReading | null,
): { from: string; slot: EngineModuleSlot; voices: LatentVoiceReading[] } | null {
  const numeral = dimensionNumeral(dimension);
  // As the engine has it: a generator that plays (not Idle) sends; the lowest-numbered one wins.
  const sending = (d: string) => sendsVoices(chains[d]);
  const senders = Object.keys(chains)
    .filter((d) => d !== dimension && siblingDimension(d, numeral) === dimension && sending(d) && voicesTo(readingOf(d), numeral).length)
    .sort((a, b) => RANKS.indexOf(dimensionNumeral(a)) - RANKS.indexOf(dimensionNumeral(b)));
  const from = senders[0];
  const slot = from ? chains[from].find((s) => s.moduleId === LATENT_GENERATOR_ID) : undefined;
  return from && slot && !parseClock(slot.params?.clock) ? { from, slot, voices: voicesTo(readingOf(from), numeral) } : null;
}

/** The module that makes a chain's notes itself, if one does (`OWNS_NOTES`): its name. Such a dimension takes no voice. */
export const ownerOf = (chain: readonly EngineModuleSlot[]): string | null => {
  const slot = chain.find((s) => OWNS_NOTES.has(s.moduleId));
  return slot ? MODULE_CATALOG.get(slot.moduleId)?.manifest.type ?? slot.moduleId : null;
};
/** The chain's Latent Space, the one the engine plays (its first), when it plays (not Idle): it sends its voices. */
export const sendsVoices = (chain: readonly EngineModuleSlot[]): boolean => {
  const slot = chain.find((s) => s.moduleId === LATENT_GENERATOR_ID);
  return !!slot && !slotIsOff(slot);
};
/** Its instrument plays notes (a dimension that doesn't has no note head: it takes no voice). */
export const playsNotes = (chain: readonly EngineModuleSlot[]) => chain.some((slot) => {
  const manifest = MODULE_CATALOG.get(slot.moduleId)?.manifest;
  return manifest?.kind === 'instrument' && manifest.plays === 'notes';
});

/** Names a voices list ("Chords+Bass"), and leads it by lane when it is drums only (as the engine reads it). */
const voicesSource = (voices: readonly LatentVoiceReading[]) => {
  const drums = voices.length > 0 && voices.every((v) => v.kind === 'drums');
  return { word: voices.map((v) => v.name).join('+'), drums };
};

/**
 * Every dimension other than `from` that leads with something. `readingOf`: what a dimension's
 * Latent Generator plays (its reading): a voices model's voices are named in place of its kind where
 * they play, the drums alone by lane.
 */
export function clockSources(
  chains: Readonly<Record<string, readonly EngineModuleSlot[]>>, from: string | null | undefined, readingOf?: (dimension: string) => LatentReading | null,
): ClockSource[] {
  const found: ClockSource[] = [];
  for (const [dimension, chain] of Object.entries(chains)) {
    if (dimension === from) continue;
    const lead = leadIn(chain);
    // As the engine takes them: only where nothing makes its own notes and the instrument plays notes.
    const received = readingOf && !ownerOf(chain) && playsNotes(chain) ? receivedIn(chains, dimension, readingOf) : null;
    if (received) {
      const { word, drums } = voicesSource(received.voices);
      found.push({
        dimension, numeral: dimensionNumeral(dimension), off: slotIsOff(received.slot),
        generator: `${word} · from ${dimensionNumeral(received.from)}`, lanes: drums ? DRUM_LANES.map((name, v) => ({ voice: v, name })) : [], notes: !drums,
      });
      continue;
    }
    if (!lead) continue;
    const { slot, kind } = lead;
    const type = MODULE_CATALOG.get(slot.moduleId)?.manifest.type;
    const base = { dimension, numeral: dimensionNumeral(dimension), off: slotIsOff(slot) };
    if (kind === 'drums') found.push({ ...base, generator: type ?? 'Drum Sequencer', lanes: drumLanes(chain, slot), notes: false });
    else if (kind === 'latent') {
      const reading = readingOf?.(dimension);
      const here = reading?.voices ? voicesSource(voicesTo(reading, dimensionNumeral(dimension))) : null;
      const drums = here ? here.drums : reading?.loop ? reading.loop.kind === 'drums' : kindOf(slot.params ?? {}) === 'drums';
      const word = here ? here.word || 'No voice' : drums ? 'Percussion' : 'Melody';
      found.push({ ...base, generator: `${type ?? 'Latent Space'} · ${word}`, lanes: drums ? DRUM_LANES.map((name, v) => ({ voice: v, name })) : [], notes: !drums });
    } else found.push({ ...base, generator: type ?? 'Step Sequencer', lanes: [], notes: true });
  }
  return found.sort((a, b) => a.dimension.localeCompare(b.dimension, undefined, { numeric: true }));
}

/**
 * What the list reads of the chains: each dimension's Drum Sequencer, its beats, voice notes and power,
 * and the slots that name its keys. The chains are new whenever an axis moves a value (every frame):
 * the list is worked out again only when this changes.
 */
const patternIds = new WeakMap<object, number>();
let nextPatternId = 1;
/** A pattern's identity: a new one is new beats (an edit replaces the object). */
const patternId = (pattern: unknown): number => {
  if (!pattern || typeof pattern !== 'object') return 0;
  let id = patternIds.get(pattern);
  if (!id) patternIds.set(pattern, (id = nextPatternId++));
  return id;
};

function sourcesKey(chains: Readonly<Record<string, readonly EngineModuleSlot[]>>, readingOf: (dimension: string) => LatentReading | null): string {
  // A voices model's routes reach the dimensions it sends to: read once, whole.
  // A voices model's routes reach the dimensions it sends to: the readings' version stands for them.
  return `${latentReadingsVersion()};` + Object.entries(chains).map(([dimension, chain]) => {
    const lead = leadIn(chain);
    // No lead: what decides whether it takes voices (its modules, its instrument) still counts.
    if (!lead) return `${dimension}|${chain.map((s) => `${s.moduleId}:${slotIsOff(s)}`).join(',')}`;
    const { slot, kind } = lead;
    const what = kind === 'drums'
      ? `${Array.from({ length: MAX_VOICES }, (_, v) => slot.params?.[voiceKey('note', v)] ?? '').join(',')}|${patternId(slot.pattern)}`
      : kind === 'latent' ? `${slot.params?.kind ?? ''}|${slot.params?.clock ?? ''}|${readingOf(dimension)?.loop?.kind ?? ''}` : '';
    return `${dimension}|${kind}|${slot.slotId}|${chain.map((s) => s.moduleId).join(',')}|${what}|${slotIsOff(slot)}`;
  }).join(';');
}

const noSubscribe = () => () => {};
const noKey = () => '';
const NO_SOURCES: readonly ClockSource[] = Object.freeze([]);

/**
 * `clockSources` over the voice's chains, followed as they change. It follows only what the list
 * reads (`sourcesKey`): a value moving elsewhere renders nothing. Null `from`: none, and no subscription.
 */
export function useClockSources(from: string | null | undefined): readonly ClockSource[] {
  const modules = useEngineModules();
  const readingOf = useCallback((d: string) => modules.latentReading(d), [modules]);
  const read = useCallback(() => sourcesKey(modules.getChains(), readingOf), [modules, readingOf]);
  // The chains, and the Latent readings (a voice decoded, or moved to another dimension).
  const subscribe = useCallback((listener: () => void) => {
    const chains = modules.subscribe(listener);
    const readings = onLatentReadings(listener);
    return () => { chains(); readings(); };
  }, [modules]);
  const key = useSyncExternalStore(from ? subscribe : noSubscribe, from ? read : noKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the part of the chains the list reads
  return useMemo(() => (from ? clockSources(modules.getChains(), from, readingOf) : NO_SOURCES), [key, from, modules, readingOf]);
}
