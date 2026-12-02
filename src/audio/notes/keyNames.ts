/**
 * What a key is called where it lands: one source for every surface that shows a note (the Drum
 * Sequencer's voices, the piano roll's key column, Keys, a MIDI effect's screen).
 *
 * The instrument says what its keys are (its definition's `keymap`): pitches, or a kit of named
 * sounds. A note module's key is followed through every MIDI effect after it (`routeNote`, the
 * main-thread mirror of each one's .dsp) to the instrument, and named as the instrument receives it.
 * The key is the identity: what routing carries is what the label names. Nothing here is stored;
 * every peer works it out from the same rack. Instruments standard §4; the shape follows MIDNAM's
 * note name lists, CLAP's note-name extension and SFZ's `label_keyN`.
 */
import type { ParamValues } from '../../rack/types';
import type { ModuleDefinition, PanelContext, RoutedNote } from '../modules/schema';
import { GM_DRUM_NAMES } from './gmDrums';
import { noteName } from './noteNames';
import { slotIsOff } from '../modules/power';

/** What an instrument's keys are, at its current values. */
export interface Keymap {
  /** Pitches (a synth, a pitched sampler) or a set of sounds, each on its key (a kit). */
  kind: 'pitched' | 'kit';
  /** The keys that sound, low and high, inclusive. Absent: all 128. */
  range?: readonly [number, number];
  /**
   * The kit's keys in the order a list of them shows (its pads), each with its name if it has one:
   * the only keys that sound. Absent on a `gm-drums` kit: every GM drum key within `range` does.
   */
  keys?: readonly KeyName[];
  /** The kit follows General MIDI's drum keys: a key it doesn't name takes the GM name. */
  layout?: 'gm-drums';
}

/** One key of a kit. */
export interface KeyName {
  /** 0 … 127: the MIDI note that plays it. */
  key: number;
  /** "Snare", a sample's name. Absent: "Voice n", n its place in the kit's keys. */
  name?: string;
  /** Six characters at most, for a pad. Absent: the name. */
  short?: string;
}

/** A key, named as it lands. */
export interface KeyLabel {
  name: string;
  short: string;
  /** What the instrument it reaches plays: a pitch, or a kit's sound. */
  kind: 'pitch' | 'kit';
  /** The key the instrument receives, after the MIDI effects between; null when one drops it. */
  played: number | null;
  /** It reaches no sound: dropped on the way, outside the instrument's range, or no key of its kit. */
  silent: boolean;
}

export type KeyNamer = (key: number) => KeyLabel;

/**
 * What the names of the keys `from` sends depend on, as one string: the slots from it to the first
 * notes instrument (their module, bypass and values). Equal strings, equal names, so a value moving
 * elsewhere in the chain (an effect after the instrument, another dimension) renames nothing.
 */
export function keyNamingKey(chain: readonly NamingSlot[], from: string | null, lookup: NamingLookup): string {
  const start = from === null ? 0 : chain.findIndex((slot) => slot.slotId === from) + 1;
  if (from !== null && start === 0) return '';
  let key = '';
  for (const slot of chain.slice(start)) {
    key += `|${slot.moduleId}:${slotIsOff(slot) ? 'off' : 'on'}:${JSON.stringify(slot.params ?? {})}:${JSON.stringify(slot.assets ?? {})}`;
    if (lookup(slot.moduleId)?.kind === 'instrument') break;
  }
  return key;
}

/** A MIDI effect after the note's source: its own note arithmetic, at its values. */
export type NoteStep = { route: NonNullable<ModuleDefinition['routeNote']>; values: ParamValues };

/** A note through MIDI effects, as their units play it: null once one drops it. */
export function routeThrough(steps: readonly NoteStep[], context: PanelContext, note: RoutedNote): RoutedNote | null {
  let n: RoutedNote | null = note;
  for (const step of steps) n = n === null ? null : step.route(step.values, context, n);
  return n;
}

/** A velocity as the main thread carries it (0 … 1) on the lanes' scale, 1 … 127, for a mirror. */
export const velocityOf = (velocity: number): number => Math.max(1, Math.min(127, Math.round(velocity * 127)));


/**
 * What a slot of a chain does to a note on its way down, the one rule every walk of a chain follows
 * (key names here, a MIDI effect's screen in screenFeeds): a step (a MIDI effect's own arithmetic, at
 * `values`), 'passes' (not a note module, bypassed, or a generator the note layer plays beside the chain:
 * notes go through as they are) or 'opaque' (a generator in the chain makes notes of its own; a MIDI
 * effect without routeNote can't be followed).
 */
export function noteStepOf(definition: (Pick<ModuleDefinition, 'kind' | 'routeNote' | 'readsMessages'> & { manifest?: { render?: string } }) | null | undefined, slot: { bypass?: number }, values: ParamValues): NoteStep | 'passes' | 'opaque' {
  // A generator the note layer plays (a Drum Sequencer, a Latent Generator) sits outside the chain: the
  // keys before it reach the instrument as they are. One in the chain makes notes of its own.
  if (definition?.kind === 'generator') return definition.manifest?.render === 'player' ? 'passes' : 'opaque';
  // A module that only shows the messages (the MIDI Monitor) moves no note: its values are no step.
  if (definition?.kind !== 'midi' || slotIsOff(slot) || definition.readsMessages) return 'passes';
  return definition.routeNote ? { route: definition.routeNote, values } : 'opaque';
}

/** The parts of a definition the naming reads. */
type NamingDefinition = Pick<ModuleDefinition, 'kind' | 'routeNote' | 'keymap'> & { manifest: { plays?: string; render?: string; assets?: readonly { key: string; default: string }[] } };
export type NamingLookup = (moduleId: string) => NamingDefinition | undefined;

/** The slots the naming reads: a chain's, in order. */
type NamingSlot = { slotId: string; moduleId: string; params?: ParamValues; bypass?: number; assets?: Readonly<Record<string, string>> };

const pitchLabel = (key: number, silent: boolean): KeyLabel => {
  const name = noteName(key);
  return { name, short: name, kind: 'pitch', played: key, silent };
};

/** A key named by a keymap (none: a pitched instrument across all 128 keys). */
export function keyLabel(keymap: Keymap | undefined, key: number): KeyLabel {
  const [low, high] = keymap?.range ?? [0, 127];
  const outside = key < low || key > high;
  if (keymap?.kind !== 'kit') return pitchLabel(key, outside);
  const keys = keymap.keys ?? [];
  const index = keys.findIndex((entry) => entry.key === key);
  const own = index >= 0 ? keys[index] : undefined;
  const gm = keymap.layout === 'gm-drums' ? GM_DRUM_NAMES.get(key) : undefined;
  // A kit that lists its keys sounds on those alone; a GM kit that lists none, on GM's.
  const sounds = keys.length ? !!own : !!gm;
  if (outside || !sounds) return { ...pitchLabel(key, true), kind: 'kit' };
  if (own?.name) return { name: own.name, short: own.short ?? own.name, kind: 'kit', played: key, silent: false };
  if (gm) return { name: gm.name, short: own?.short ?? gm.short, kind: 'kit', played: key, silent: false };
  const name = `Voice ${index + 1}`;
  return { name, short: own?.short ?? name, kind: 'kit', played: key, silent: false };
}

/**
 * How the keys a slot sends are named (null `from`: notes entering the chain's head, as MIDI in and
 * Keys play them): through each MIDI effect after it that isn't bypassed, by the first `notes`
 * instrument after it. With none there yet, a key reads as its pitch; so it does when a generator
 * stands between (it plays notes of its own), or the source isn't in the chain.
 */
export function keyNamer(chain: readonly NamingSlot[], from: string | null, lookup: NamingLookup, context: PanelContext): KeyNamer {
  const start = from === null ? 0 : chain.findIndex((slot) => slot.slotId === from) + 1;
  // A source no longer in the chain (a slot just removed): its keys read as pitches.
  if (from !== null && start === 0) return (key) => pitchLabel(key, false);
  const steps: NoteStep[] = [];
  let keymap: Keymap | undefined;
  for (const slot of chain.slice(start)) {
    const definition = lookup(slot.moduleId);
    if (definition?.kind === 'instrument') {
      if (definition.manifest.plays === 'notes') {
        // Its assets as it plays them: what the slot stores, the manifest's defaults for the rest.
        const assets = Object.fromEntries((definition.manifest.assets ?? []).map((asset) => [asset.key, slot.assets?.[asset.key] ?? asset.default]));
        keymap = definition.keymap?.(slot.params ?? {}, context, assets);
      }
      break;
    }
    const step = noteStepOf(definition, slot, slot.params ?? {});
    // A generator makes notes of its own, and a MIDI effect without routeNote can't be followed: the
    // keys that reach it aren't the ones that land.
    if (step === 'opaque') return (key) => pitchLabel(key, false);
    if (step !== 'passes') steps.push(step);
  }
  return (key) => {
    // Named at no velocity in particular: only what a key does decides its name.
    const played = routeThrough(steps, context, { key, vel: null });
    if (played !== null) return keyLabel(keymap, played.key);
    return { ...pitchLabel(key, true), kind: keymap?.kind === 'kit' ? 'kit' : 'pitch', played: null };
  };
}
