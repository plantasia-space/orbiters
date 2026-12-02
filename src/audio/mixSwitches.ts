/**
 * @file src/audio/mixSwitches.ts
 * @description The mix's switches, Solo and Mute, as one set per kind: each World and Moon dimension's
 * Channel, and each body's in the Main mix. A press sets one; a press with ⌘ (Ctrl) sets it and turns
 * every other switch of its kind off, so one gesture clears the Solos (or the Mutes) a mix has piled up:
 * pressed on one that is on, it goes off with them; pressed on one that is off, it is the only one left on.
 *
 * Pure: the Studio's rack and play's running voice each list their switches and write what comes back.
 */
import { DIMENSION_IDS, isChannel, type DimensionId } from '../rack/constants';
import { parseBusDimensionId } from './mainBus';

export const MIX_SWITCH_KINDS = Object.freeze(['solo', 'mute'] as const);
export type MixSwitchKind = (typeof MIX_SWITCH_KINDS)[number];
export const isMixSwitchKind = (key: string): key is MixSwitchKind => (MIX_SWITCH_KINDS as readonly string[]).includes(key);

/** A switch's place: a dimension's Channel, or (no `dimension`) the body's in the Main mix. */
export interface MixSwitchTarget {
  body: 'world' | 'moon';
  dimension?: DimensionId;
}

export interface MixSwitchState extends MixSwitchTarget {
  on: boolean;
}

/** A press: the switch, what it is set to, and whether the others of its kind go off with it. */
export interface MixSwitchChange extends MixSwitchTarget {
  kind: MixSwitchKind;
  on: boolean;
  only?: boolean;
}

/** The Main mix's key for a body's switch (`worldSolo`, `moonMute`). */
export const mixerSwitchKey = (body: MixSwitchTarget['body'], kind: MixSwitchKind) =>
  `${body}${kind === 'solo' ? 'Solo' : 'Mute'}` as const;

/** A Main mix key's switch (`worldSolo` → the World's Solo); null for a level. */
export function mixerSwitchOf(key: string): { body: MixSwitchTarget['body']; kind: MixSwitchKind } | null {
  for (const body of ['world', 'moon'] as const) {
    for (const kind of MIX_SWITCH_KINDS) if (key === mixerSwitchKey(body, kind)) return { body, kind };
  }
  return null;
}

const samePlace = (a: MixSwitchTarget, b: MixSwitchTarget) => a.body === b.body && a.dimension === b.dimension;

/**
 * What a press writes: `pressed` to `on`; with `only`, every other switch of the set that is on goes off.
 * Only what changes comes back.
 */
export function mixSwitchWrites(states: readonly MixSwitchState[], pressed: MixSwitchTarget, on: boolean, only: boolean): MixSwitchState[] {
  const writes: MixSwitchState[] = [];
  for (const state of states) {
    if (samePlace(state, pressed)) {
      if (state.on !== on) writes.push({ ...state, on });
    } else if (only && state.on) writes.push({ ...state, on: false });
  }
  return writes;
}

/**
 * A Channel's Solo or Mute among a slot's values written (one key): its switch, else null. The voice's
 * id for the dimension (`EW::I`, `moon:I`); a World one by its place among `worldIds`.
 */
export function channelSwitchOf(
  dimensionId: string,
  worldIds: readonly string[],
  slot: { moduleId: string },
  values: Readonly<Record<string, number | string>>,
): Omit<MixSwitchChange, 'only'> | null {
  const entries = Object.entries(values);
  if (!isChannel(slot) || entries.length !== 1) return null;
  const [key, value] = entries[0];
  if (!isMixSwitchKind(key)) return null;
  const bus = parseBusDimensionId(dimensionId);
  if (bus && bus.body !== 'moon') return null;
  const dimension = bus ? (bus.dimension as DimensionId) : DIMENSION_IDS[worldIds.indexOf(dimensionId)];
  return dimension ? { kind: key, body: bus ? 'moon' : 'world', dimension, on: value === 'on' } : null;
}
