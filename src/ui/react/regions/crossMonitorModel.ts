/**
 * @file src/ui/react/regions/crossMonitorModel.ts
 * @description What play's monitor shows of a dimension: per axis, its one value; the Panels that
 * are on, in their order, each as it says (its screen or its range lines), mapped or not; and the
 * words a toggle's flip leaves over the grid ("LFO on · Envelope off"). The voice's axes and chain
 * in, what to draw out; pure.
 *
 * Rule for play: show only what the knobs and toggles can't tell. So an axis with one parameter
 * reads that parameter's value; with several, the knob's own degrees; with none, a dash. A toggle's
 * on/off is already on its hexagon, so its words name only what changed. An axis may flip a switch
 * (it reads "on" or "off", and its line sits at one end or the other) and a toggle may set a number
 * (its words read the value).
 */
import { AXIS_KEYS, MODULE_BYPASS, STAR_MIXER, isBodyAxes, panelPlaces, type AxisKey } from '../../../rack';
import { drivenValue, fitToParam, heldMapping, mappingId, switchIsOn, type AxisMapping } from '../../../audio/modules/axisMapping';
import { autoToggleName, nameInfo, playLabelOf, type VoiceAxes } from '../../../audio/modules/axisNames';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { panelName, paramFormat } from '../../../audio/modules/panel';
import { findParam, hasScreen, isMappable, switchValues, symlogOf, type ModuleDefinition, type NumberParam, type PanelContext } from '../../../audio/modules/schema';
import { STAR_MIXER_DEFINITION, isMixerSwitch } from '../../../audio/modules/starMixer';
import type { ParamValues } from '../../../rack/types';
import type { EngineModuleSlot } from '../engine/engineTypes';
import { captionOf, fixedTargetOf, moduleNameOf, type NamedSlot } from '../../../audio/modules/mappingTargets';
import { slotIsSilent } from '../../../audio/modules/power';

/** A parameter an axis drives, as a line from its min to its max. */
export interface MonitorLine {
  id: string;
  /** "Multimode Filter · Cutoff". */
  label: string;
  /** Where it is, as read ("1.2 kHz"), or "muted". */
  value: string;
  /** Where it is along the line, 0 (min) … 1 (max). */
  position: number;
  /** Where it rests along the line. */
  rest: number;
  muted: boolean;
}

/** A module whose Panel shows its screen: the view builds it, with the voice's feeds. */
export interface MonitorScreen {
  slotId: string;
  slot: EngineModuleSlot;
  definition: ModuleDefinition;
}

/**
 * A Panel that is on, as its place in the grid shows it: its screen when it is set to Screen, and a
 * range line per mapped parameter, every axis's (all a Panel set to Mapping shows, and what a screen
 * falls back to when the cells are too small for one).
 */
export interface MonitorModule {
  /** Its slot. */
  id: string;
  /** Its module's name ("Multimode Filter"), for a place with nothing mapped to show. */
  name: string;
  screen: MonitorScreen | null;
  lines: MonitorLine[];
}

export interface CrossMonitor {
  /** Per axis, its one value: the parameter's with one, the knob's degrees with several, a dash with none. */
  values: Record<AxisKey, string>;
  /** The Panels that are on, in their order: what the grid's places show (`MAX_PANELS_ON` at most). */
  places: MonitorModule[];
}

const degreesOf = (value: number) => `${Math.round(value)}°`;

/** A flipped switch in words: a bypass is "bypassed" or "in", any other switch "on" or "off". */
const flipWord = (bypass: boolean, on: boolean) => (bypass ? (on ? 'bypassed' : 'in') : on ? 'on' : 'off');

/**
 * Where `value` sits between a mapping's min and max, on the parameter's own curve (log for an
 * exponential one, the knob's taper for a symmetric-log one).
 */
export function along(mapping: AxisMapping, param: NumberParam, value: number): number {
  const { min, max } = mapping;
  if (min === max) return 0.5;
  const log = param.curve === 'exp' && min > 0 && max > 0 && value > 0;
  const knee = param.curve === 'symlog' && param.knee ? param.knee : 0;
  const t = knee
    ? (symlogOf(value, knee) - symlogOf(min, knee)) / (symlogOf(max, knee) - symlogOf(min, knee))
    : log ? Math.log(value / min) / Math.log(max / min) : (value - min) / (max - min);
  return Math.min(1, Math.max(0, t));
}

/**
 * What the monitor shows. `degrees` is where each axis is; a mapped parameter reads the value the
 * voice runs (`chain`), else the one its axis would give it.
 */
export function crossMonitor(
  axes: VoiceAxes,
  chain: readonly EngineModuleSlot[],
  degrees: Readonly<Record<AxisKey, number>>,
  mutedLabel = 'muted',
  /** The Main mix as it runs: its screen's values, and its switches as they are. */
  mixer: Readonly<ParamValues> | null = null,
  /** The body the dimension sits on: each Panel is named as its panel says it there ("Moon channel"). */
  body: PanelContext['body'] = undefined,
): CrossMonitor {
  const named: PanelContext = body ? { body } : {};
  const values = {} as Record<AxisKey, string>;
  // Every mapped parameter of a slot, as a line, axis by axis: what its place shows set to Mapping.
  const linesOf = new Map<string, MonitorLine[]>();
  const lineOf = (owner: string, line: MonitorLine) => {
    const lines = linesOf.get(owner) ?? [];
    if (!linesOf.has(owner)) linesOf.set(owner, lines);
    lines.push(line);
  };
  // Body axes holds the mappings onto the World's and Moon's axes: their lines are its Panel's.
  const axesSlot = chain.find(isBodyAxes);
  for (const axis of AXIS_KEYS) {
    const read: string[] = [];
    for (const mapping of axes.mappings[axis]) {
      const muted = axes.muted.includes(mappingId(mapping.module, mapping.parameter));
      const slot = chain.find((s) => s.slotId === mapping.module);
      if (!slot) {
        const id = mappingId(mapping.module, mapping.parameter);
        // A body's Solo or Mute on the Main mix, flipped past its point: on or off, as it runs.
        if (mapping.module === STAR_MIXER && isMixerSwitch(mapping.parameter)) {
          const held = muted ? heldMapping(mapping) : mapping;
          const running = mixer?.[mapping.parameter];
          const on = running === undefined ? switchIsOn(held, degrees[axis]) : running === 'on';
          read.push(flipWord(false, on));
          const caption = findParam(STAR_MIXER_DEFINITION.manifest, mapping.parameter)?.caption ?? mapping.parameter;
          lineOf(STAR_MIXER, { id, label: `${STAR_MIXER_DEFINITION.manifest.type} · ${caption}`, value: muted ? mutedLabel : flipWord(false, on), position: on ? 1 : 0, rest: switchIsOn(held, 0) ? 1 : 0, muted });
          continue;
        }
        // One of the Star's fixed targets: a Main mix level (the Main mix's Panel), or a World or Moon
        // axis (Body axes' Panel).
        const fixed = fixedTargetOf(mapping.module, mapping.parameter);
        if (!fixed) continue;
        const value = fitToParam(drivenValue(mapping, muted ? 0 : degrees[axis]), fixed.param);
        read.push(fixed.format(value));
        const owner = mapping.module === STAR_MIXER ? STAR_MIXER : axesSlot?.slotId;
        if (owner) {
          lineOf(owner, {
            id, label: `${fixed.type} · ${fixed.param.caption}`, value: muted ? mutedLabel : fixed.format(value),
            position: along(mapping, fixed.param, value), rest: along(mapping, fixed.param, mapping.equilibrium), muted,
          });
        }
        continue;
      }
      const definition = MODULE_CATALOG.get(slot.moduleId);
      if (!definition) continue;
      const param = findParam(definition.manifest, mapping.parameter);
      // A number over its range, or a switch flipped past its point: what each reads, and where it sits.
      let reading: { text: string; position: number; rest: number; caption: string };
      if (isMappable(param)) {
        const running = slot.params?.[mapping.parameter];
        const value = typeof running === 'number' ? running : fitToParam(drivenValue(mapping, muted ? 0 : degrees[axis]), param);
        const format = paramFormat(definition, param, slot.params);
        reading = { text: format(value), position: along(mapping, param, value), rest: along(mapping, param, mapping.equilibrium), caption: param.caption };
      } else {
        const flips = switchValues(definition.manifest, mapping.parameter);
        if (!flips) continue;
        const bypass = mapping.parameter === MODULE_BYPASS;
        const running = bypass ? slot.bypass : slot.params?.[mapping.parameter];
        // A muted switch is held where the axis rests.
        const held = muted ? heldMapping(mapping) : mapping;
        const on = running === undefined ? switchIsOn(held, degrees[axis]) : bypass ? slotIsSilent({ bypass: Number(running) }) : running === flips[1];
        reading = {
          text: flipWord(bypass, on),
          position: on ? 1 : 0,
          rest: switchIsOn(held, 0) ? 1 : 0,
          caption: captionOf(chain, slot.slotId, mapping.parameter),
        };
      }
      read.push(reading.text);
      const lines = linesOf.get(slot.slotId) ?? [];
      if (!linesOf.has(slot.slotId)) linesOf.set(slot.slotId, lines);
      lines.push({
        id: mappingId(mapping.module, mapping.parameter),
        label: `${definition.manifest.type} · ${reading.caption}`,
        value: muted ? mutedLabel : reading.text,
        position: reading.position,
        rest: reading.rest,
        muted,
      });
    }
    values[axis] = read.length === 0 ? '—' : read.length === 1 ? read[0] : degreesOf(degrees[axis]);
  }
  const slotOf = (slotId: string) => chain.find((s) => s.slotId === slotId);
  const places = panelPlaces(axes.panels, (panel) => panel.slotId === STAR_MIXER || !!MODULE_CATALOG.get(slotOf(panel.slotId)?.moduleId ?? '')).map((panel): MonitorModule => {
    // The Main mix: its screen from the mixer as it runs.
    if (panel.slotId === STAR_MIXER) {
      const screen = panel.show === 'screen' && mixer
        ? { slotId: STAR_MIXER, slot: { slotId: STAR_MIXER, moduleId: STAR_MIXER, params: { ...mixer } } as unknown as EngineModuleSlot, definition: STAR_MIXER_DEFINITION }
        : null;
      return { id: STAR_MIXER, name: panelName(STAR_MIXER_DEFINITION, named), screen, lines: linesOf.get(STAR_MIXER) ?? [] };
    }
    const slot = slotOf(panel.slotId)!;
    const definition = MODULE_CATALOG.get(slot.moduleId)!;
    // Naming a screen costs nothing: the view builds its curves, and only for the ones it draws.
    const screen = panel.show === 'screen' && hasScreen(definition) ? { slotId: slot.slotId, slot, definition } : null;
    return { id: slot.slotId, name: panelName(definition, named), screen, lines: linesOf.get(slot.slotId) ?? [] };
  });
  return { values, places };
}

/** A toggle's label in the jam panel: its name alone ("Mods"), or "tX" while it has none. */
export function toggleLabel(axes: VoiceAxes, chain: readonly NamedSlot[], axis: AxisKey, line = 0): string {
  const mappings = axes.toggles[line]?.[axis] ?? [];
  return playLabelOf(`t${axis.toUpperCase()}`, nameInfo(axes.toggleNames[line]?.[axis], autoToggleName(mappings, chain)).name);
}

/**
 * What a toggle's switches are now, in words, for the line its flip leaves under its axis:
 * "LFO on · Envelope off", "Bitcrusher bypassed", and "Drive +24.0 dB" for a module's number it sets.
 * Empty when it flips nothing. (A Scene knob, the Ring or the Main mix keeps its value outside the
 * chain this reads, so they leave no words.)
 */
export function toggleWords(axes: VoiceAxes, chain: readonly EngineModuleSlot[], axis: AxisKey, line = 0): string {
  return (axes.toggles[line]?.[axis] ?? []).flatMap((mapping) => {
    const slot = chain.find((s) => s.slotId === mapping.module);
    const definition = slot && MODULE_CATALOG.get(slot.moduleId);
    if (!slot || !definition) return [];
    // A number the toggle sets: its value as it runs (the toggle's while on, the panel's after).
    const param = findParam(definition.manifest, mapping.parameter);
    if (isMappable(param)) {
      const running = slot.params?.[mapping.parameter];
      const value = typeof running === 'number' ? running : param.default;
      return [`${captionOf(chain, slot.slotId, mapping.parameter)} ${paramFormat(definition, param, slot.params)(value)}`];
    }
    const values = switchValues(definition.manifest, mapping.parameter);
    if (!values) return [];
    if (mapping.parameter === MODULE_BYPASS) {
      return [`${moduleNameOf(chain, slot.slotId)} ${slotIsSilent(slot) ? 'bypassed' : 'back in'}`];
    }
    const current = slot.params?.[mapping.parameter] ?? findParam(definition.manifest, mapping.parameter)?.default;
    return [`${captionOf(chain, slot.slotId, mapping.parameter)} ${current === values[1] ? 'on' : 'off'}`];
  }).join(' · ');
}

/** Does the voice drive anything from these axes or toggles? */
export const hasCrossMappings = (axes: VoiceAxes | undefined): axes is VoiceAxes =>
  !!axes && (AXIS_KEYS.some((axis) => axes.mappings[axis].length > 0) || axes.toggles.some((line) => AXIS_KEYS.some((axis) => line[axis].length > 0)));
