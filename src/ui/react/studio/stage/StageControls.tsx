/**
 * @file src/ui/react/studio/stage/StageControls.tsx
 * @description What the Studio adds to the stage's view rail (regions/stageSlots.ts): what a pick on
 * the play UI's own body switcher (regions/BodySwitcher.tsx) means here, above it the picked
 * body's dimensions in place of the play UI's, and the Mappings device's map mode, whose selectors
 * are the stage's own knobs and toggles (mapMode.ts). The switcher is one control for play and the Studio.
 *
 * The stage and the drawer share one selection: the body and, per body, the dimension picked here
 * are the ones the drawer shows, and the other way round. A dimension switched off is not drawn.
 * The World's dimensions are also the engine's: the one picked is the one the engine plays (its
 * axes, the keys and MIDI that switch it), both ways.
 *
 * Picking a body is the `studio.selectBody` capability, and it takes the camera there (the Star's
 * orbit is centred on its system's barycenter); a body the rack does not have is disabled.
 */
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import { getT } from '../../../../i18n/index';
import { useEngineCamera, useEngineDims, useEngineModules, useEngineVoiceId } from '../../engine/EngineContext';
import { useEngineSnapshot, useEngineSubscription } from '../../engine/useEngineSubscription';
import { useTriggerGroup } from '../../parameters';
import { dimensionComponentId } from '../../regions/DimensionSelector';
import { BodyDimensionButtons, dimensionLabel, useBodyDimensionKeys } from '../../regions/bodyDimensions';
import { useBusDimensionProps } from '../../regions/BusDimensionTargets';
import { BODY_SELECT_EVENT, type BodySelectDetail } from '../../../../input/bodySelect';
import { useCameraAxes, type StageMapping, type StageSlots } from '../../regions/stageSlots';
import { flippersKey, useTransportMapping } from './transportMapping';
import { useMapMode } from '../mappings/mapMode';
import { enabledOf } from '../dimensions/routingPresets';
import { busDimensionId, parseBusDimensionId } from '../../../../audio/mainBus';
import type { PlantasiaPreset } from '../../../../presets';
import { loadedRack } from '../rack/presetTargets';
import { DIMENSIONS, bodyOf, rackOf, type BodyKey, type DimensionId, type Rack } from '../rack/stageRack';
import type { createStudioSession } from '../session/studioSession';
import type { Clip, RackRecord, SlotPattern } from '../../../../rack/types';
import type { NoteClipSet } from '../../../../rack/clipSet';
import { hasOwnLook } from '../../../../rack/look';
import { BODY_KEYS, TRANSPORT_TARGET, isChannel } from '../../../../rack/constants';
import { listToggleClaims } from '../../../../rack/claims';

type Session = ReturnType<typeof createStudioSession>;

/** A string of the stage's, or its English default (filled in the same way) before the strings load. */
const tr = (key: string, defaultValue: string, options: Record<string, unknown> = {}) =>
  (getT()(`studio.stage.${key}`, { defaultValue, ...options }) as string) ||
  defaultValue.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options[name] ?? ''));

/**
 * Pick a body, wherever it is picked (the stage's switcher, the drawer): `studio.selectBody`, and the
 * camera goes there (World, Moon, or the Star system's barycenter).
 */
export function usePickBody(session: Session) {
  const camera = useEngineCamera();
  return useCallback((body: BodyKey) => {
    session.selectBody(body);
    camera.setFocus(body);
  }, [session, camera]);
}

/**
 * Keeps the World's picked dimension and the engine's active one the same, both ways: a pick in the
 * Studio (the stage or the drawer) makes the engine play it; a switch in the engine (keys, MIDI)
 * picks it in the Studio. Q, W and E pick the body here too, and with the Moon or the Star picked,
 * 1, 2 and 3 pick that body's dimension. Mounted for as long as the Studio is
 * open, whatever the stage draws.
 */
export function DimensionFocusSync({ session }: { session: Session }) {
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  const dims = useEngineDims();
  useEngineSubscription(dims);
  // A key aimed at other voices is theirs (with no voice id, a single Orbiter: every key is ours).
  const voiceId = useEngineVoiceId();
  const aimedHere = useCallback((voiceIds: readonly string[] | undefined) => !voiceId || !voiceIds?.length || voiceIds.includes(voiceId), [voiceId]);
  const world = view.stage.dimension.world;
  const engineIds = dims.list().map((o) => o.id);
  const engineKey = engineIds.join('|');
  const active = dims.active();

  // Q, W, E pick a body too (the keys already moved the camera).
  useEffect(() => {
    const onKey = (event: Event) => {
      const { body, voiceIds } = (event as CustomEvent<BodySelectDetail>).detail ?? {};
      if (!aimedHere(voiceIds)) return;
      if (body && bodyOf(session.docStore.getSnapshot().doc.rack, body)) session.selectBody(body);
    };
    document.addEventListener(BODY_SELECT_EVENT, onKey);
    return () => document.removeEventListener(BODY_SELECT_EVENT, onKey);
  }, [session, aimedHere]);

  // 1, 2, 3 with the Moon or the Star picked: that body's dimension, not the World's.
  useBodyDimensionKeys(() => {
    const body = session.view.getSnapshot().stage.body;
    return { body, on: enabledOf(docRack(session), body) };
  }, (id, body) => session.selectDimension(id, body));

  // Both effects read the live pick and the live engine, never this render's copies: when both
  // run in one commit (on open, or a pick racing a key) each would otherwise undo the other's
  // write from a stale value, and the two would flip each other forever.
  // On open the Studio takes the dimension the engine is already playing, so the first run of the
  // Studio → engine push is skipped.
  const opened = useRef(false);
  // A World pick here or in the drawer: the engine plays that dimension.
  useEffect(() => {
    if (!opened.current) {
      opened.current = true;
      return;
    }
    const picked = session.view.getSnapshot().stage.dimension.world;
    const target = engineIds[DIMENSIONS.indexOf(picked)];
    if (target && dims.active() !== target) dims.setActive(target);
    // engineKey stands for engineIds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, dims, world, engineKey]);
  // A switch in the engine (keys, MIDI): the World's dimension picked here.
  useEffect(() => {
    const id = DIMENSIONS[engineIds.indexOf(dims.active() ?? '')];
    if (id && id !== session.view.getSnapshot().stage.dimension.world) session.selectDimension(id, 'world');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, dims, active]);
  return null;
}

/** The rack being edited, as the session holds it now. */
const docRack = (session: Session) => session.docStore.getSnapshot().doc.rack as Rack | undefined;

/**
 * The picked body's dimensions, drawn as the play UI draws its own (tallies, I on top): only
 * the ones switched on, the picked one active. Picking one is `studio.selectDimension`.
 */
function DimensionPicker({ session }: { session: Session }) {
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  const dims = useEngineDims();
  useEngineSubscription(dims);
  const body = view.stage.body;
  // The engine's dimensions are the World's, in order: I, II, III (the ones switched on).
  const engineIds = dims.list().map((o) => o.id);

  // The Moon's and the Star's buttons are MIDI targets as the World's (BusDimensionTargets holds them).
  const busProps = useBusDimensionProps();
  // A learned MIDI control keeps switching the World's dimensions, as in the play UI.
  const getMidiProps = useTriggerGroup(
    engineIds.map((engineId, i) => ({ componentId: dimensionComponentId(engineId), onTrigger: () => session.selectDimension(DIMENSIONS[i], 'world'), scope: 'GLOBAL' as const })),
  );

  // Which dimensions are on, as one string: a knob writing the rack doesn't redraw the picker.
  const onKey = useSyncExternalStore(session.docStore.subscribe, () => enabledOf(docRack(session), body).join(' '));
  const on = onKey ? (onKey.split(' ') as DimensionId[]) : [];
  // The dimensions with a look of their own (an untied Panel or Ring): the ladder marks them.
  const ownKey = useSyncExternalStore(session.docStore.subscribe, () => {
    const rack = docRack(session) as unknown as RackRecord | undefined;
    return rack?.bodies[body] ? DIMENSIONS.filter((id) => hasOwnLook(rack, body, id)).join(' ') : '';
  });
  const own = new Set(ownKey.split(' '));
  if (on.length === 0) return null;
  const label = dimensionLabel;

  return (
    <BodyDimensionButtons
      on={on}
      picked={view.stage.dimension[body]}
      pick={(id) => session.selectDimension(id)}
      label={(id) => (own.has(id) ? `${label(id)} · ${tr('ownLook', 'own look')}` : label(id))}
      ownLook={(id) => own.has(id)}
      midiProps={(id) => {
        if (body !== 'world') return busProps(body, id);
        const engineId = engineIds[DIMENSIONS.indexOf(id)];
        return engineId ? getMidiProps(dimensionComponentId(engineId)) : {};
      }}
    />
  );
}

/** What the Studio hands the play UI it wraps: its body pick, its dimension buttons and its map mode. */
export function useStudioStageSlots(session: Session): StageSlots {
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  const pick = usePickBody(session);
  const picked = view.stage.body;
  // A body picked off the stage (the paired phone's): the Studio's own pick, as a tap on its rail.
  const camera = useEngineCamera();
  useEffect(() => camera.onAxesRequest?.((dimensionId) => {
    const at = dimensionId ? parseBusDimensionId(dimensionId) : null;
    // A dimension switched off is not picked, nor its body.
    if (at && !enabledOf(docRack(session), at.body).includes(at.dimension as DimensionId)) return;
    pick(at ? at.body : 'world');
    if (at) session.selectDimension(at.dimension as DimensionId);
  }), [camera, pick, session]);
  const dimensionSelector = useMemo(() => <DimensionPicker session={session} />, [session]);
  // A Moon or Star dimension picked: the stage's axes and toggles are that dimension's, as the
  // drawer's are. The World's follow the engine's active dimension (DimensionFocusSync).
  const axesDimension = picked === 'world' ? undefined : busDimensionId(picked, view.stage.dimension[picked]);
  useCameraAxes(axesDimension);
  const dims = useEngineDims();
  // A generator sits in the World's head rack: the voice's dimension at index i is the rack's I, II, III.
  const rackDimensionOf = useCallback((dimensionId: string) => DIMENSIONS[dims.list().findIndex((d) => d.id === dimensionId)], [dims]);
  // Any module's place in the rack: a Moon's or the Star's by its id (`moon:I`), else the World's.
  const rackPlaceOf = useCallback((dimensionId: string): { body: BodyKey; dimension: DimensionId } | null => {
    const bus = parseBusDimensionId(dimensionId);
    const dimension = bus ? bus.dimension as DimensionId : rackDimensionOf(dimensionId);
    return dimension ? { body: bus ? bus.body : 'world', dimension } : null;
  }, [rackDimensionOf]);
  const setSlotParams = useCallback((dimensionId: string, slotId: string, values: Readonly<Record<string, number | string>>, commit: boolean, turn?: string) => {
    const place = rackPlaceOf(dimensionId);
    if (!place) return;
    try {
      session.setModuleParams({ ...place, slotId, values: { ...values }, ...(turn ? { turn } : {}) }, commit ? 'commit' : 'preview');
    } catch (error) {
      console.warn('[modules] the rack refused the values', error);
    }
  }, [rackPlaceOf, session]);
  // The Main mix's screen in the monitor, into the rack as the drawer's panel writes it.
  const setMixerParam = useCallback<NonNullable<StageSlots['setMixerParam']>>((key, value, commit) => {
    try {
      session.setMixerParam({ key, value }, commit ? 'commit' : 'preview');
    } catch (error) {
      console.warn('[modules] the rack refused a mixer value', error);
    }
  }, [session]);
  // A Solo or Mute pressed anywhere on the stage (the mixer, a screen), into the rack.
  const setMixSwitch = useCallback<NonNullable<StageSlots['setMixSwitch']>>((change) => {
    try {
      session.setMixSwitch(change);
    } catch (error) {
      console.warn('[modules] the rack refused a switch', error);
    }
  }, [session]);
  // The header's key, tempo and launch grid: what the Orbiter plays in, into the rack.
  const setPlay = useCallback<NonNullable<StageSlots['setPlay']>>((change, commit) => {
    try {
      session.setPlay(change, commit ? 'commit' : 'preview');
    } catch (error) {
      console.warn('[modules] the rack refused a key, tempo or launch grid', error);
    }
  }, [session]);
  // The mixer overlay's faders, into the rack: a body's level in the Main mix, or a dimension's Channel level.
  const setLevel = useCallback<NonNullable<StageSlots['setLevel']>>((target, db, commit) => {
    const mode = commit ? 'commit' : 'preview';
    try {
      if (!target.dimension) {
        setMixerParam(target.body === 'world' ? 'worldLevel' : 'moonLevel', db, commit);
        return;
      }
      const channel = rackOf(docRack(session), target.body, target.dimension).find(isChannel);
      if (channel) session.setModuleParam({ body: target.body, dimension: target.dimension, slotId: channel.slotId, key: 'level', value: db }, mode);
    } catch (error) {
      console.warn('[modules] the rack refused the level', error);
    }
  }, [session, setMixerParam]);
  // The piano roll's clip, into the rack: the voice's dimension at index i is the rack's I, II, III.
  const setClip = useCallback((dimensionId: string, clip: Clip | null, commit: boolean, place?: number, turn?: string) => {
    const dimension = rackDimensionOf(dimensionId);
    if (!dimension) return;
    try {
      session.setClip({ body: 'world', dimension, clip, ...(place !== undefined ? { place } : {}), ...(turn ? { turn } : {}) }, commit ? 'commit' : 'preview');
    } catch (error) {
      console.warn('[modules] the rack refused the clip', error);
    }
  }, [rackDimensionOf, session]);
  // The dimension's clip set (a launch named or made, a clip renamed or emptied), into the rack.
  const setClips = useCallback((dimensionId: string, clips: NoteClipSet, commit: boolean, launch?: boolean, turn?: string) => {
    const dimension = rackDimensionOf(dimensionId);
    if (!dimension) return;
    try {
      session.setClips({ body: 'world', dimension, clips, ...(launch ? { launch: true } : {}), ...(turn ? { turn } : {}) }, commit ? 'commit' : 'preview');
    } catch (error) {
      console.warn('[modules] the rack refused the clips', error);
    }
  }, [rackDimensionOf, session]);
  // A sequencer's content (a Drum Sequencer's beats, a Step Sequencer's patterns), into the rack, like its values.
  const setSlotPattern = useCallback((dimensionId: string, slotId: string, pattern: SlotPattern, commit: boolean, values?: Readonly<Record<string, number | string>>, launch?: boolean, turn?: string) => {
    const dimension = rackDimensionOf(dimensionId);
    if (!dimension) return;
    try {
      session.setPattern({ body: 'world', dimension, slotId, pattern, ...(values ? { values: { ...values } } : {}), ...(launch ? { launch: true } : {}), ...(turn ? { turn } : {}) }, commit ? 'commit' : 'preview');
    } catch (error) {
      console.warn('[modules] the rack refused the beats', error);
    }
  }, [rackDimensionOf, session]);
  // A REC take writes into the rack the Studio saves (its notes, its hits), held until REC goes off and
  // then one undo step, not into the running voice the Studio hands its draft to.
  const modules = useEngineModules();
  useEffect(() => {
    modules.setRecWriter({
      clip: (dimensionId, place, clip, commit, take) => setClip(dimensionId, clip, commit, place, take),
      pattern: (dimensionId, slotId, pattern, commit, take) => setSlotPattern(dimensionId, slotId, pattern, commit, undefined, undefined, take),
      values: (dimensionId, slotId, values, commit, take) => setSlotParams(dimensionId, slotId, values, commit, take),
      launch: (dimensionId, set, take) => setClips(dimensionId, set, false, undefined, take),
    });
    return () => modules.setRecWriter(null);
  }, [modules, setClip, setClips, setSlotParams, setSlotPattern]);
  // A module preset from its screen's header: the rack's own load, as the dock's preset menu does (one
  // undo step; a refusal throws, for the menu to say why).
  const loadSlotPreset = useCallback((dimensionId: string, slotId: string, preset: PlantasiaPreset, listed?: { library: string; id: string }) => {
    const place = rackPlaceOf(dimensionId);
    const rack = docRack(session) as unknown as RackRecord | undefined;
    if (!place || !rack) return;
    session.replaceRack(loadedRack(rack, { kind: 'module', ...place, slotId }, preset, listed).rack);
  }, [rackPlaceOf, session]);
  // A module's asset (the Sampler's instrument, picked on its surface), into the rack.
  const setSlotAsset = useCallback((dimensionId: string, slotId: string, key: string, ref: string) => {
    const place = rackPlaceOf(dimensionId);
    if (!place) return;
    try {
      session.setAsset({ ...place, slotId, key, ref });
    } catch (error) {
      console.warn('[modules] the rack refused the instrument', error);
    }
  }, [rackPlaceOf, session]);
  // The Mappings device's map mode, for the body and dimension it shows. Map mode says when it is live:
  // while the device is on screen and its dimension is on (a Map left on behind a shut drawer must not
  // keep the knobs from turning), in the Instrument step and in the Visual step alike.
  const dimension = view.stage.dimension[picked];
  const { live: armed, pick: mapPick, select } = useMapMode(session, picked, dimension);
  // What the slots need of the rack, read as primitives: the Studio shell that holds them must not
  // re-render (header and all) each time a knob writes a value into the rack.
  // Whether this dimension has toggles to map (the stage offers its toggles only then).
  const toggles = useSyncExternalStore(session.docStore.subscribe, () => Boolean(bodyOf(docRack(session), picked)?.dimensions.find((d) => d.id === dimension)?.toggles?.[0]));
  const { kind, axis: pickedAxis, toggle: pickedToggle } = mapPick;
  // Who flips the transport's buttons now, in any body (the voice has one transport): one string, so
  // the stage re-renders only when a claim on it moves. `body.dimension.axis` per button.
  const flippers = useSyncExternalStore(session.docStore.subscribe, () => flippersKey(BODY_KEYS.flatMap((body) =>
    listToggleClaims(bodyOf(docRack(session), body) as never)
      .filter((claim) => claim.module === TRANSPORT_TARGET)
      .map((claim) => ({ key: claim.parameter, body, dimension: claim.dimensionId, axis: claim.axis })))));
  // The header's transport: map mode offers its buttons as soon as it is on, to the toggle last picked.
  const transport = useTransportMapping({
    session, body: picked, dimension, offered: armed && toggles ? pickedToggle : null, flippers, select,
  });
  const mapping = useMemo<StageMapping>(() => ({
    armed,
    transport,
    toggles,
    picked: { kind, axis: kind === 'axis' ? pickedAxis : pickedToggle },
    pick: select,
    rename: (what, axis, name) => {
      if (what === 'axis') session.setAxisName({ body: picked, dimension, axis, name });
      else session.setToggleName({ body: picked, dimension, axis, name });
    },
  }), [armed, toggles, kind, pickedAxis, pickedToggle, select, session, picked, dimension, transport]);
  // Which bodies the rack has, as one string: the slots keep their object while a knob writes the
  // rack, so the stage and everything under the context don't re-render on every value.
  const present = useSyncExternalStore(session.docStore.subscribe, () => BODY_KEYS.filter((body) => bodyOf(docRack(session), body)).join(' '));
  // A camera on a body the Orbiter doesn't have (a key pressed for it, the body just removed) goes back to
  // the World, as the rail draws no such body.
  const focus = useEngineSnapshot(camera, () => camera.getFocus());
  useEffect(() => {
    if (!present.split(' ').includes(focus)) camera.setFocus('world');
  }, [camera, focus, present]);
  return useMemo(() => ({
    studio: true,
    bodies: {
      picked,
      pick,
      // Every body drawn can be picked; a Moon or Star the Orbiter doesn't have yet isn't drawn (the
      // drawer adds it).
      enabled: () => true,
      shown: (body: BodyKey) => present.split(' ').includes(body),
    },
    dimensionSelector,
    axesDimension,
    setSlotParams,
    setLevel,
    setMixSwitch,
    setMixerParam,
    setClip,
    setClips,
    setSlotPattern,
    setSlotAsset,
    loadSlotPreset,
    setPlay,
    mapping,
  }), [picked, pick, present, dimensionSelector, axesDimension, setSlotParams, setLevel, setMixSwitch, setMixerParam, setClip, setClips, setSlotPattern, setSlotAsset, loadSlotPreset, setPlay, mapping]);
}
