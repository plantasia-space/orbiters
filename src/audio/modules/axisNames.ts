/**
 * @file src/audio/modules/axisNames.ts
 * @description What a dimension's axes and toggles are called, and what a voice holds of them for
 * play to show: one pure place, so the Studio's axes module, the stage knobs, the jam panel and the
 * monitor name them alike.
 *
 * An axis (or a toggle) the author named keeps that name. One they did not is named after what it
 * drives, while that says it: the parameter's caption ("Cutoff"), with "+1" once there are two
 * ("Grain size +1"); a toggle after its first switch ("LFO", "Bitcrusher bypass").
 */
import { AXIS_KEYS, MODULE_BYPASS, type AxisKey, type DevicePanel } from '../../rack';
import { heldMapping, mappingId, NO_MAPPINGS, type AxisMapping, type AxisMappings } from './axisMapping';
import { captionOf, moduleNameOf, type NamedSlot } from './mappingTargets';
import type { ToggleMappings } from './toggleDriver';

/** Per axis, the author's own name, if any. */
export type AxisNames = Readonly<Partial<Record<AxisKey, string>>>;

/**
 * What a voice holds of a dimension's axes and toggles, for play to read: the mappings as the author
 * made them, the ones muted for a listen (by `mappingId`), each line of toggles, the names the
 * author gave, and how play shows each device (its Panel). The voice drives from it; the monitor and
 * the jam panel show it.
 */
export interface VoiceAxes {
  mappings: AxisMappings;
  muted: readonly string[];
  toggles: readonly ToggleMappings[];
  names: AxisNames;
  /** Per line of toggles, the names the author gave. */
  toggleNames: readonly AxisNames[];
  /** One Panel per sound slot, in the order play shows them (on ones only show). */
  panels: readonly DevicePanel[];
}

export const NO_VOICE_AXES: VoiceAxes = Object.freeze({
  mappings: NO_MAPPINGS,
  muted: Object.freeze([]) as readonly string[],
  toggles: Object.freeze([]) as readonly ToggleMappings[],
  names: Object.freeze({}),
  toggleNames: Object.freeze([]) as readonly AxisNames[],
  panels: Object.freeze([]) as readonly DevicePanel[],
});

/** A switch as a toggle's automatic name reads it: its caption, or "Bitcrusher bypass" for a bypass. */
function switchNameOf(chain: readonly NamedSlot[], slotId: string, key: string): string {
  if (key !== MODULE_BYPASS) return captionOf(chain, slotId, key);
  return `${moduleNameOf(chain, slotId).split(' ')[0]} bypass`;
}

const withMore = (first: string, count: number) => (count > 1 ? `${first} +${count - 1}` : first);

/** An axis's automatic name: its first parameter's caption, "+n" for the rest; empty when it drives nothing. */
export function autoAxisName(mappings: readonly AxisMapping[], chain: readonly NamedSlot[]): string {
  return mappings.length ? withMore(captionOf(chain, mappings[0].module, mappings[0].parameter), mappings.length) : '';
}

/** A toggle's automatic name: its first switch, "+n" for the rest; empty when it flips nothing. */
export function autoToggleName(mappings: readonly { module: string; parameter: string }[], chain: readonly NamedSlot[]): string {
  return mappings.length ? withMore(switchNameOf(chain, mappings[0].module, mappings[0].parameter), mappings.length) : '';
}

/** An axis's or a toggle's name as shown: the author's, else the automatic one (`auto`). */
export function nameInfo(custom: string | undefined, automatic: string): { name: string; auto: boolean } {
  return custom ? { name: custom, auto: false } : { name: automatic, auto: true };
}

/** "X · Cuts": the letter, then the name when there is one (the Studio, where the letter picks). */
export const labelOf = (letter: string, name: string) => (name ? `${letter} · ${name}` : letter);

/**
 * As play shows an axis or a toggle: its name alone ("Cuts", "Frequency"), the author's or the
 * automatic one; the letter ("X", "tX") only while it has none.
 */
export const playLabelOf = (letter: string, name: string) => name || letter;

/**
 * The mappings as the voice drives them: a mapping muted for a listen holds its parameter at rest
 * (min and max at its equilibrium), so the axis moves everything else it drives. The same object
 * when nothing is muted.
 */
export function heldAtRest(mappings: AxisMappings, muted: readonly string[]): AxisMappings {
  if (!muted.length) return mappings;
  const hold = (m: AxisMapping) => (muted.includes(mappingId(m.module, m.parameter)) ? heldMapping(m) : m);
  return Object.fromEntries(AXIS_KEYS.map((axis) => [axis, mappings[axis].map(hold)])) as unknown as AxisMappings;
}
