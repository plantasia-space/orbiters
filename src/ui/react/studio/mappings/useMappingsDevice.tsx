/**
 * @file src/ui/react/studio/mappings/useMappingsDevice.tsx
 * @description The Mappings device's state, for both drawers that show it. The axes (X, Y, Z), the Map
 * switch and the pick are one; the list is the drawer's own: the Instrument step's lists what the axes
 * drive in the sound (the modules' parameters, the toggles' switches, the Star's fixed targets), the
 * Visual step's what they drive in the scene (the visual modules' knobs, by visual slot id, read as
 * "Filters · Test glow"). Every edit is the rack's undoable capability.
 */
import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';

import { getT } from '../../../../i18n/index';
import { useEngineMidi, useEngineModules } from '../../engine/EngineContext';
import type { EngineModuleSlot } from '../../engine/engineTypes';
import { MODULE_CATALOG } from '../../../../audio/modules/catalog';
import { paramFormat } from '../../../../audio/modules/panel';
import { findParam, isMappable, mappingDefaults, switchValues, type ModuleManifest, type NumberParam } from '../../../../audio/modules/schema';
import { isFlipMapping, keepSlots, mappingId, ownerOf, type AxisKey, type AxisMappings } from '../../../../audio/modules/axisMapping';
import { autoAxisName, autoToggleName, labelOf, nameInfo } from '../../../../audio/modules/axisNames';
import { captionOf, fixedTargetOf, moduleNameOf } from '../../../../audio/modules/mappingTargets';
import type { MixerValues } from '../../../../audio/mainBus';
import { AXIS_KEYS, MODULE_BYPASS, STAR_MIXER } from '../../../../rack/constants';
import { STAR_MIXER_DEFINITION } from '../../../../audio/modules/starMixer';
import { targetKindOf } from '../../../../rack';
import { SCENE_CATALOG, sceneFormat, sceneValues } from '../../../../visual/scene/catalog';
import type { AxesModuleProps, AxisMappingEdit, AxisMappingRow } from './AxesModule';
import { AXES_MODULE, axisMappingsOf, autoVisualsOf, bodyOf, isFolded, mappingKey, visualRackOf, type BodyKey, type DimensionId, type Rack } from '../rack/stageRack';
import { dimensionTag } from '../../../../rack/constants';
import { isMidiLearnOn, useMapDevice, useMapMode, useMapModeKeys } from './mapMode';
import { axisLetter, toggleLetter } from './mappableCard';
import type { createStudioSession } from '../session/studioSession';

type Session = ReturnType<typeof createStudioSession>;

const tr = (key: string, defaultValue: string, options: Record<string, unknown> = {}) =>
  getT()(`studio.modules.${key}`, { defaultValue, ...options }) as string;

/** A module of the dimension's sound rack as the device reads it: its values as they run. */
export interface MappingSlot {
  slotId: string;
  moduleId: string;
  params: Record<string, number | string>;
  bypass?: number;
}

const split = (ids: string) => (ids ? ids.split('|') : []);

/** Which list the device shows: what the axes drive in the sound, or in the scene. */
export type MappingsList = 'sound' | 'visual';

export function useMappingsDevice({ list, session, rack, body, dimension, drawerHeight, slots, running, dim, mixerShown, dimensionOn, keysEnabled, icon }: {
  list: MappingsList;
  session: Session;
  rack: Rack | undefined;
  body: BodyKey;
  dimension: DimensionId;
  drawerHeight: number;
  /** The dimension's sound rack, at its values. */
  slots: readonly MappingSlot[];
  /** The voice's running chain for the dimension (what the axes drive now), if it runs. */
  running: readonly EngineModuleSlot[] | undefined;
  /** The voice's dimension (null when it runs nothing). */
  dim: string | null;
  /** The Star's mixer as it runs (null for the World and the Moon). */
  /** The Main mix as it runs: levels (dB) and each body's switches (`off` / `on`). */
  mixerShown: Record<string, number | string> | null;
  dimensionOn: boolean;
  /** Shift+M arms Map only where its button could. */
  keysEnabled: boolean;
  icon: ReactNode;
}) {
  const modules = useEngineModules();
  const mutedKeys = useSyncExternalStore(session.view.subscribe, () => session.view.getSnapshot().mutedMappings);
  // Map and what is picked for it (shared with the stage, whose knobs pick, and with the other drawer).
  const map = useMapMode(session, body, dimension);
  // This device is on screen for the body and dimension: the stage and the cards follow it.
  useMapDevice(session, body, dimension, dimensionOn);
  // One mode or the other: arming Map leaves MIDI learn (and MIDI learn disarms Map, useMapModeKeys).
  const midi = useEngineMidi();
  const { setArmed } = map;
  const setMapArmed = useCallback((armed: boolean) => {
    if (armed && isMidiLearnOn()) midi.exitLearnMode();
    setArmed(armed);
  }, [midi, setArmed]);
  useMapModeKeys(map.armed, setMapArmed, keysEnabled);

  // What the axes drive, as the rack holds it; a mapping onto a module no longer in the chain is not shown.
  const stored = axisMappingsOf(rack, body, dimension);
  // An edit is made against the rack as it is when it lands, not as it was when a drag began (the
  // mapping editor keeps its handler for the whole drag).
  const latestStored = useRef(stored);
  latestStored.current = stored;
  const slotIds = slots.map((slot) => slot.slotId).join('|');
  // The dimension's visual modules: each one a target, by its own slot id.
  const visualSlots = visualRackOf(rack, body, dimension);
  const sceneIds = visualSlots.map((slot) => slot.slotId).join('|');
  // Every slot a mapping can name, for its module's name: the sound chain and the visual rack.
  const named = [...slots, ...visualSlots];
  // The same arrays while nothing changed, even when the rack still holds a mapping onto a module
  // that has left (keepSlots then filters): the modules' memos depend on them.
  // The Star's axes also drive its mixer and the World's and Moon's axes, which no slot holds.
  // The drawer's own list: the sound's targets, or the visual modules'.
  const maps = useMemo(() => keepSlots(stored, new Set(list === 'visual' ? split(sceneIds) : [
    ...split(slotIds),
    ...(body === 'star' ? [STAR_MIXER, ...AXIS_KEYS.flatMap((axis) => stored[axis].map((m) => m.module).filter((m) => targetKindOf(m) === 'bodyAxis'))] : []),
  ])),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [stored.x, stored.y, stored.z, slotIds, sceneIds, body, list]);
  // The dimension as the rack holds it (on or off): its axis names and its toggles (they flip sound
  // switches).
  const rackDimension = bodyOf(rack, body)?.dimensions.find((d) => d.id === dimension);
  const fullToggleLine = rackDimension?.toggles[0];
  // The Visual step's list, like its axes: only what it shows (the visual modules' knobs). Names stay the toggle's own.
  const toggleLine = list === 'sound' ? fullToggleLine
    : fullToggleLine && visualSlots.length
      ? Object.fromEntries(AXIS_KEYS.map((axis) => [axis, { ...fullToggleLine[axis], mappings: fullToggleLine[axis].mappings.filter((m) => targetKindOf(m.module) === 'visual') }])) as unknown as typeof fullToggleLine
      : undefined;
  // The mappings muted for a listen (the session's, never saved), by the parameter they drive.
  const isMuted = (module: string, parameter: string) => mutedKeys.includes(mappingKey({ body, dimension, module, parameter }));
  const axisInfo = (axis: AxisKey) => ({
    ...nameInfo(rackDimension?.axes[axis].name, autoAxisName(maps[axis], named)),
    count: maps[axis].length,
    heard: maps[axis].filter((m) => !isMuted(m.module, m.parameter)).length,
  });
  const axesInfo = { x: axisInfo('x'), y: axisInfo('y'), z: axisInfo('z') };
  const axisLabelOf = (axis: AxisKey) => labelOf(axisLetter(axis), axesInfo[axis].name);
  const axisLabels = { x: axisLabelOf('x'), y: axisLabelOf('y'), z: axisLabelOf('z') };
  /** A mapping id (`slot:parameter`) back into what it names. */
  const refOf = (id: string) => {
    const cut = id.lastIndexOf(':');
    return { module: id.slice(0, cut), parameter: id.slice(cut + 1) };
  };
  const toggleOwnerOf = (module: string, parameter: string): AxisKey | null =>
    AXIS_KEYS.find((axis) => toggleLine?.[axis].mappings.some((m) => m.module === module && m.parameter === parameter)) ?? null;
  const toggleLabelOf = (axis: AxisKey) => labelOf(toggleLetter(axis), toggleLine && fullToggleLine ? nameInfo(fullToggleLine[axis].name, autoToggleName(fullToggleLine[axis].mappings, named)).name : '');
  const toggleLabels = { x: toggleLabelOf('x'), y: toggleLabelOf('y'), z: toggleLabelOf('z') };

  /** The dimension's mappings, through the rack's undoable edit: one change, one undo step. */
  const setMappings = (next: AxisMappings, mode: 'preview' | 'commit' = 'commit') =>
    session.setAxisMappings({ body, dimension, mappings: { x: [...next.x], y: [...next.y], z: [...next.z] } }, mode);
  /** The stored mapping a row's id names, as the rack holds it when the call lands. */
  const mappingOf = (id: string) => AXIS_KEYS.flatMap((axis) => latestStored.current[axis]).find((m) => mappingId(m.module, m.parameter) === id);
  // A parameter another axis owns shows locked; clicking it maps nothing (the rack would refuse it).
  const mapTo = (axis: AxisKey, slotId: string, param: NumberParam) => {
    if (!ownerOf(latestStored.current, slotId, param.key)) session.addAxisMapping({ body, dimension, axis, mapping: { module: slotId, parameter: param.key } });
  };
  const editMappingOf = (id: string, edit: AxisMappingEdit, commit: boolean) => {
    const mapping = mappingOf(id);
    if (mapping) session.editAxisMapping({ body, dimension, module: mapping.module, parameter: mapping.parameter, edit }, commit ? 'commit' : 'preview');
  };
  // A parameter let go stays where its axis left it: that value becomes its own, in the same step.
  // The voice knows where that is.
  const unmap = (id: string) => {
    const mapping = mappingOf(id);
    if (!mapping) return;
    const kind = targetKindOf(mapping.module);
    const left = kind === 'mixer'
      ? modules.getMixer()[mapping.parameter as keyof MixerValues]
      : kind === 'visual'
        ? (dim ? modules.getScenes()[dim] : undefined)?.find((s) => s.slotId === mapping.module)?.params[mapping.parameter]
        : running?.find((s) => s.slotId === mapping.module)?.params?.[mapping.parameter];
    session.removeAxisMapping({ body, dimension, module: mapping.module, parameter: mapping.parameter, ...(typeof left === 'number' ? { value: left } : {}) });
  };

  // One Map for the device: what it arms is whichever the list shows, an axis or a toggle (an axis
  // when the dimension has no toggles to show). Nothing maps in a dimension switched off.
  const pickedAxis = map.pick.axis;
  const pickedToggle = map.pick.toggle;
  const listKind = map.pick.kind === 'toggle' && toggleLine ? 'toggle' : 'axis';
  const mappingArmed = map.live && listKind === 'axis';
  const toggleArmed = map.live && listKind === 'toggle';

  const letter = axisLetter;
  const hint = mappingArmed
    ? list === 'visual'
      ? tr('visualMappingHint', 'Mapping {{axis}} in the scene: click a Scene 3D knob to add it, or touch another axis on the Orbiter', { axis: letter(pickedAxis) })
      : tr('mappingHint', 'Mapping {{axis}}: click a control to add it, or touch another axis or toggle on the Orbiter', { axis: letter(pickedAxis) })
    : toggleArmed
      ? tr('toggleMappingHint', 'Mapping {{toggle}}: click a switch to add it, or touch another axis or toggle on the Orbiter', { toggle: `t${letter(pickedToggle)}` })
      : undefined;
  const note = !dimensionOn ? tr('dimensionOff', 'This dimension is off') : undefined;

  /**
   * The number a toggle sets, when its mapping names one (a module's live number, a visual module's knob
   * knobs, the Main mix): the parameter, how it reads, and the panel value it hands back.
   */
  const numberTarget = (
    m: { module: string; parameter: string },
    slot: MappingSlot | undefined,
    definition: ReturnType<typeof MODULE_CATALOG.get> | undefined,
  ) => {
    const plain = (format: (value: number) => string) => (value: unknown) => (typeof value === 'number' ? format(value) : '');
    if (definition && slot) {
      const param = findParam(definition.manifest, m.parameter);
      if (!isMappable(param)) return null;
      const held = dim ? modules.panelValue(dim, m.module, m.parameter) : slot.params[m.parameter];
      const format = (value: number) => paramFormat(definition, param, slot.params)(value);
      return { param, format, show: plain(format), panel: held ?? param.default };
    }
    const kind = targetKindOf(m.module);
    if (kind === 'visual') {
      const scene = visualSlots.find((slot) => slot.slotId === m.module);
      const sceneDefinition = scene ? SCENE_CATALOG.get(scene.moduleId) : null;
      const param = sceneDefinition ? findParam(sceneDefinition.manifest as unknown as ModuleManifest, m.parameter) : null;
      if (!scene || !sceneDefinition || !isMappable(param)) return null;
      const format = sceneFormat(param);
      return { param, format, show: plain(format), panel: scene.params[m.parameter] ?? param.default };
    }
    const fixed = fixedTargetOf(m.module, m.parameter, mixerShown);
    if (!fixed || !isMappable(fixed.param)) return null;
    const own = mixerShown?.[m.parameter];
    return { param: fixed.param, format: fixed.format, show: plain(fixed.format), panel: typeof own === 'number' ? own : fixed.param.default };
  };

  // The picked axis's rows, as the mapping list shows them: the parameter, its module, its range.
  const rows: AxisMappingRow[] = maps[pickedAxis].flatMap((m): AxisMappingRow[] => {
    const base = {
      muted: isMuted(m.module, m.parameter),
      id: mappingId(m.module, m.parameter),
      min: m.min,
      equilibrium: m.equilibrium,
      max: m.max,
      curveLow: m.curveLow,
      curveHigh: m.curveHigh,
    };
    // A visual module: its knob, its range, and its module's own mapping defaults.
    if (targetKindOf(m.module) === 'visual') {
      const scene = visualSlots.find((slot) => slot.slotId === m.module);
      const definition = scene ? SCENE_CATALOG.get(scene.moduleId) : null;
      const param = definition ? findParam(definition.manifest as unknown as ModuleManifest, m.parameter) : null;
      if (!scene || !definition || !isMappable(param)) return [];
      const values = sceneValues(definition, scene.params);
      return [{
        ...base,
        target: param.caption,
        module: moduleNameOf(named, m.module),
        range: { min: param.min, max: param.max, step: param.step, precision: param.precision, format: sceneFormat(param) },
        defaults: mappingDefaults(param, (key) => values[key]),
      }];
    }
    const slot = slots.find((s) => s.slotId === m.module);
    // A module in the chain, or one of the Star's fixed targets (its mixer, a World or Moon axis).
    const definition = slot && MODULE_CATALOG.get(slot.moduleId);
    // A two-state switch (a module's bypass or enable, a body's Mute or Solo on the Main mix): one flip
    // point, not a range.
    const switchOwner = definition ?? (m.module === STAR_MIXER ? STAR_MIXER_DEFINITION : undefined);
    if (switchOwner && isFlipMapping(m, switchOwner.manifest)) {
      return [{
        ...base,
        target: captionOf(named, m.module, m.parameter),
        module: switchOwner.manifest.type,
        range: { min: 0, max: 1, step: 0.01, precision: 2 },
        flip: { threshold: m.threshold ?? 0.5, inverse: !!m.inverse },
      }];
    }
    const fixed = definition ? undefined : fixedTargetOf(m.module, m.parameter, mixerShown);
    const param = definition ? findParam(definition.manifest, m.parameter) : fixed?.param;
    if ((!definition && !fixed) || !isMappable(param)) return [];
    const values = definition ? slot?.params : mixerShown;
    return [{
      ...base,
      target: param.caption,
      module: definition?.manifest.type ?? fixed!.type,
      range: { min: param.min, max: param.max, step: param.step, precision: param.precision, format: definition ? paramFormat(definition, param, values) : fixed!.format },
      defaults: fixed ? fixed.start((key) => values?.[key]) : mappingDefaults(param, (key) => values?.[key]),
    }];
  });

  const axesProps: AxesModuleProps = {
    drawerHeight,
    fold: {
      folded: isFolded(rack, body, dimension, AXES_MODULE),
      onToggle: () => session.foldModule({ body, dimension, module: AXES_MODULE, folded: !isFolded(rack, body, dimension, AXES_MODULE) }),
    },
    icon,
    name: tr('mappingsName', 'Mappings'),
    disabled: !dimensionOn,
    axes: axesInfo,
    axis: pickedAxis,
    kind: listKind,
    mapping: mappingArmed || toggleArmed,
    onMappingChange: setMapArmed,
    // The body and its dimension, as the drawer names them everywhere ("EW:II"), or why it is idle.
    sub: note ?? dimensionTag(body, dimension),
    // Under the list, not in the header: arming a mapping must not move the modules.
    hint,
    mappings: rows,
    onMappingEdit: editMappingOf,
    onMappingRemove: unmap,
    onMappingMute: (id, muted) => session.muteAxisMapping({ body, dimension, ...refOf(id), muted }),
    onMappingMove: (id, axis) => session.moveAxisMapping({ body, dimension, ...refOf(id), axis }),
    toggles: toggleLine ? Object.fromEntries(AXIS_KEYS.map((axis) => [axis, {
      ...nameInfo(toggleLine[axis].name, autoToggleName(fullToggleLine![axis].mappings, named)),
      count: toggleLine[axis].mappings.length,
    }])) as AxesModuleProps['toggles'] : undefined,
    toggleRows: toggleLine ? Object.fromEntries(AXIS_KEYS.map((axis) => [axis, toggleLine[axis].mappings.map((m) => {
      const slot = slots.find((s) => s.slotId === m.module);
      const definition = slot && MODULE_CATALOG.get(slot.moduleId);
      const values = definition ? switchValues(definition.manifest, m.parameter) : null;
      // A number a toggle sets: its range for the field, and the panel value it hands back.
      const number = values ? null : numberTarget(m, slot, definition);
      // Its panel value: what the rack holds, or for a bypass the power button (the World's voice
      // knows it while a toggle holds the module out).
      const panel = m.parameter === MODULE_BYPASS
          ? (dim ? modules.panelValue(dim, m.module, MODULE_BYPASS) : slot?.bypass) ?? 0
          : slot?.params[m.parameter] ?? (definition && findParam(definition.manifest, m.parameter)?.default);
      return {
        id: mappingId(m.module, m.parameter),
        target: `${moduleNameOf(named, m.module)} · ${captionOf(named, m.module, m.parameter)}`,
        panelOn: !!values && panel === values[1],
        inverse: !!m.inverse,
        // The transport's buttons are live state a hand changes too: the toggle sets them both ways.
        ...(targetKindOf(m.module) === 'transport' ? { follows: true } : {}),
        ...(number ? {
          number: {
            on: m.on ?? (m.inverse ? number.param.min : number.param.max),
            panel: number.show(number.panel),
            range: { min: number.param.min, max: number.param.max, step: number.param.step, precision: number.param.precision, format: number.format },
          },
        } : {}),
      };
    })])) as unknown as AxesModuleProps['toggleRows'] : undefined,
    toggleAxis: pickedToggle,
    onSwitchInverse: (id, inverse) => session.editToggleMapping({ body, dimension, ...refOf(id), inverse }),
    onSwitchOn: (id, on) => session.editToggleMapping({ body, dimension, ...refOf(id), on }),
    onSwitchRemove: (id) => session.removeToggleMapping({ body, dimension, ...refOf(id) }),
    // The Visual step's Auto visuals: whether adding or mapping a sound module also adds or maps the visual module it suggests.
    ...(list === 'visual' ? {
      follow: {
        on: autoVisualsOf(rack, body, dimension),
        label: tr('autoVisuals', 'Auto visuals'),
        onChange: (auto: boolean) => session.setAutoVisuals({ body, dimension, auto }),
      },
    } : {}),
  };

  return {
    axesProps, map, stored, maps, mutedKeys, isMuted, axisLabelOf, axisLabels, toggleLine, toggleOwnerOf, toggleLabels,
    pickedAxis, pickedToggle, mappingArmed, toggleArmed, setMappings, mapTo, unmap,
  };
}
