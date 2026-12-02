/**
 * @file src/ui/react/regions/MixerOverlay.tsx
 * @description The mixer — the gain rail's extension: its toggle opens the levels that come before the
 * output, as more of the same rail to its left, over the scene and with no background of its own.
 *
 * The rail's fader is the output (the premix, after the Star), so the Star is not drawn here. What is:
 * each body's level in the Main mix (World, Moon), then its dimensions' Channel levels after it. The two
 * levels are always separate controls, whatever the number of dimensions: the body's is the group, the
 * dimension's is its own, and the layout never changes under a hand as dimensions come and go. Every
 * column is the rail's own — the same slider, the same readout, the same label slot under it — at one
 * fixed width, so the distance between sliders never depends on the digits shown.
 *
 * Above each World dimension's fader stand its sends, one row per Moon dimension that is on: a knob and
 * its readout, the same Channel send the Dimensions tab turns (`sendI`…). The knob is the module panel's
 * own; the readout is the faders' (drag it, or press it for the numeric keypad). Which Moon dimension a
 * row sends to is said once, above the World's own fader, not in every column. They hang above the
 * column rather than in it, so the faders keep the output's height and baseline.
 *
 * The name under each column is its switch, lit while it isn't muted (a Solo elsewhere doesn't dim it): a body's in the Main mix, a dimension's
 * its Channel's; a press mutes it or brings it back, with ⌘ (Ctrl) every other Mute off too.
 *
 * Every fader is a MIDI target (a CC sweeps it over its range), mapped while the overlay is open or from
 * its anchors while it is closed, so a controller keeps its mapping whether or not the mixer is shown.
 * Nothing here owns a level. A body's level is the Main mix's (`worldLevel` / `moonLevel`), a dimension's
 * is its Channel's `level`. A fader writes both the stored value (into the Studio's rack, one undo step,
 * through `StageSlots.setLevel`) and the running one, so a level a mapped axis drives follows the hand
 * as well as the axis: whichever moved last holds it.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { BODY_GLYPH, CornerButton } from 'plantasia.space-design/react';
import { AudioSlider } from 'plantasia.space-design/react/arrow';
import { ModuleKnob, type ModulePanelControl } from 'plantasia.space-design/react/module-components';

import { getT } from '../../../i18n/index';
import { useEngineDims, useEngineModules } from '../engine/EngineContext';
import { busDimensionId } from '../../../audio/mainBus';
import { mixerParam } from '../../../audio/modules/starMixer';
import { MODULE_MANIFEST as CHANNEL_MANIFEST } from '../../../audio/modules/audio-effects/channel/v1/manifest';
import { findParam, isNumberParam, type NumberParam } from '../../../audio/modules/schema';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { modulePanelProps } from '../../../audio/modules/panel';
import { CHANNEL_SLOT, DIMENSION_IDS, SEND_DIMENSIONS, isChannel, sendKey, type DimensionId } from '../../../rack/constants';
import { BODY_LABEL } from './BodySwitcher';
import { LevelReadout, useLevelKeypad } from './LevelReadout';
import { useValueTargets } from '../parameters';
import { CollapsedMidiAnchors } from './CollapsedMidiAnchors';
import { MOD_WORD } from './surfaceShift';
import { useMixSwitch, useStageSlots } from './stageSlots';
import { useMixerOpen, MIXER_FADE_MS } from './PlayFrame';

type MixBody = 'world' | 'moon';

const HANDLE_SIZE_PX = 16;

/** A fader's range, read from the parameter it sets: the same declaration the engine and the Studio's knob read. */
interface LevelRange {
  min: number;
  max: number;
  step: number;
  /** Where a reset goes. */
  rest: number;
}
const rangeOf = (param: NumberParam | null | undefined): LevelRange => {
  if (!param) throw new Error('mixer: a level parameter is missing from its manifest');
  return { min: param.min, max: param.max, step: param.step ?? 1, rest: param.default };
};
const channelLevel = findParam(CHANNEL_MANIFEST, 'level');
/** Each body's level (the Main mix's World and Moon) and a dimension's (its Channel's), by what owns it. */
const BODY_RANGE: Readonly<Record<MixBody, LevelRange>> = {
  world: rangeOf(mixerParam('worldLevel')),
  moon: rangeOf(mixerParam('moonLevel')),
};
const DIMENSION_RANGE = rangeOf(isNumberParam(channelLevel) ? channelLevel : null);
/** The Channel as the module's panel builds it: the send knobs are its own controls. */
const CHANNEL = MODULE_CATALOG.get(CHANNEL_SLOT.moduleId)!;
/** A send knob's size, px: the Dimensions tab's strip knob. */
const SEND_KNOB_PX = 30;
/** Every send's range: the Channel's own (`sendI`, `sendII`… share one declaration). */
const sendParam = findParam(CHANNEL_MANIFEST, sendKey(SEND_DIMENSIONS[0]));
const SEND_RANGE = rangeOf(isNumberParam(sendParam) ? sendParam : null);
/** Every write lands inside the range, whoever asks (a slider, the keypad, a controller). */
const within = (range: LevelRange, db: number) => Math.min(range.max, Math.max(range.min, db));

interface MixDimension {
  id: DimensionId;
  /** The voice's id for it (`EW::I`… in the World, `moon:I` in the Moon). */
  engineId: string;
  slotId: string;
  level: number;
  muted: boolean;
  /** A World dimension's sends to the Moon, by key (`sendI`…). */
  sends?: Record<string, number>;
}

interface MixRow {
  body: MixBody;
  level: number;
  muted: boolean;
  dimensions: MixDimension[];
}

const tr = (key: string, defaultValue: string, options?: Record<string, unknown>) =>
  (getT()(`mixer.${key}`, { defaultValue, ...options }) as string) || defaultValue;

/** A fader's MIDI component id: `mixer-world`, `mixer-world-I`, `mixer-moon-II`. Saved mappings key on it. */
const midiIdOf = (body: MixBody, dimension?: DimensionId) => `mixer-${body}${dimension ? `-${dimension}` : ''}`;
/** A send knob's MIDI component id: `mixer-world-I-send-II` (World dimension I's send to Moon dimension II). */
const sendMidiIdOf = (dimension: DimensionId, moonId: DimensionId) => `${midiIdOf('world', dimension)}-send-${moonId}`;
/** A channel's on/off switch: a press on a pad or key flips it. */
const switchMidiIdOf = (body: MixBody, dimension?: DimensionId) => `${midiIdOf(body, dimension)}-on`;
/** How long after the last controller message a swept level commits (one undo step for a sweep). */
const MIDI_COMMIT_MS = 250;

/** The rail's readout, without its unit (the rail beside it says dB, and eight of these must fit). */
const formatLevel = (db: number) => `${db >= 0 ? '+' : '−'}${Math.abs(db).toFixed(1)}`;

/**
 * Each body that has a dimension running, with its level and its dimensions' Channel levels. Read as one
 * string of what is drawn, so a knob turning anywhere else in the rack re-renders nothing here: the
 * rail is always on screen and the overlay is closed most of the time.
 */
function useMixRows(): MixRow[] {
  const modules = useEngineModules();
  const dims = useEngineDims();
  const signature = useSyncExternalStore(modules.subscribe, () => {
    const chains = modules.getChains();
    const mixer = modules.getMixer();
    const dimension = (id: DimensionId | undefined, engineId: string): MixDimension | null => {
      const slot = chains[engineId]?.find((s) => isChannel(s));
      if (!id || !slot) return null;
      const level = slot.params?.level;
      // A World dimension's sends to the Moon (the Moon's Channel has none).
      const sends = engineId.startsWith('moon:') ? undefined : Object.fromEntries(SEND_DIMENSIONS.flatMap((moonId) => {
        // Read as the knob reads it: a stored '-12' plays, and reads, as -12.
        const value = Number(slot.params?.[sendKey(moonId)]);
        return slot.params?.[sendKey(moonId)] != null && Number.isFinite(value) ? [[sendKey(moonId), value]] : [];
      }));
      return { id, engineId, slotId: slot.slotId, level: typeof level === 'number' ? level : 0, muted: slot.params?.mute === 'on', ...(sends ? { sends } : {}) };
    };
    const world = dims.list().map((d, i) => dimension(DIMENSION_IDS[i], d.id));
    const moon = DIMENSION_IDS.map((id) => dimension(id, busDimensionId('moon', id)));
    const rows: MixRow[] = [
      { body: 'world', level: mixer.worldLevel, muted: mixer.worldMute === 'on', dimensions: world.filter((d): d is MixDimension => !!d) },
      { body: 'moon', level: mixer.moonLevel, muted: mixer.moonMute === 'on', dimensions: moon.filter((d): d is MixDimension => !!d) },
    ];
    return JSON.stringify(rows.filter((row) => row.dimensions.length > 0));
  });
  return useMemo(() => JSON.parse(signature) as MixRow[], [signature]);
}

/**
 * A fader's meter: the slider's `source`, read each frame from a tap the column opens while it is on
 * screen (the overlay is closed most of the time, so nothing is read while it is). The loudest side.
 * `of` is a body (`world`, `moon`) or a dimension's engine id (`EW::I`, `moon:I`); it keys the tap, so
 * a column re-renders without re-opening it.
 */
function useMeter(of: string): () => number {
  const modules = useEngineModules();
  const tap = useRef<{ read(): number[] | null; dispose(): void } | null>(null);
  useEffect(() => {
    tap.current = of === 'world' || of === 'moon' ? modules.bodyLevel(of) : modules.dimensionLevel(of);
    return () => {
      tap.current?.dispose();
      tap.current = null;
    };
  }, [modules, of]);
  return useCallback(() => {
    const reading = tap.current?.read();
    return reading ? Math.max(reading[0] ?? 0, reading[1] ?? 0) : 0;
  }, []);
}

/**
 * One column of the rail's own: the slider with its meter, its readout, and its name where the rail has
 * its toggle, as a toggle too: lit while it isn't muted, pressed it mutes.
 */
function LevelFader({ label, name, nameLabel, muted, onMute, value, range, meter, midi, switchMidi, locked, onLive, onCommit, sends }: {
  label: string;
  /** What stands under it: a dimension's id, or a body's glyph. */
  name: ReactNode;
  /** Its name in words, for its switch: "World", "Moon II". */
  nameLabel: string;
  muted: boolean;
  onMute(muted: boolean): void;
  value: number;
  /** The parameter's own range and rest (the Moon's rest is not 0). */
  range: LevelRange;
  /** What its meter reads: a body (`world`, `moon`) or a dimension's engine id. */
  meter: string;
  /** The `{ id, data-automatable }` that make its slider a MIDI-learn target. */
  midi: Record<string, string>;
  /** The same for its on/off switch. */
  switchMidi: Record<string, string>;
  locked?: boolean;
  onLive(db: number): void;
  onCommit(db: number): void;
  /** What stands above the fader: a World dimension's send knobs. */
  sends?: ReactNode;
}) {
  const source = useMeter(meter);
  const { min, max, step, rest } = range;
  // Whatever reaches the fader lands inside the range, as the rail's does through the engine's clamp.
  const live = useCallback((db: number) => onLive(within(range, db)), [onLive, range]);
  const commit = useCallback((db: number) => onCommit(within(range, db)), [onCommit, range]);
  const keypad = useLevelKeypad({
    title: label, min, max, step, defaultValue: rest, value, onLive: live, onCommit: commit,
  });
  // A hand on the fader ends a keypad ramp at once: the ramp writes through `live`/`commit` itself, so
  // only a hand comes through these, and a late frame can't land the target over it.
  const handLive = useCallback((db: number) => { keypad.stop(); live(db); }, [keypad, live]);
  const handCommit = useCallback((db: number) => { keypad.stop(); commit(db); }, [keypad, commit]);
  const onRequestEdit = keypad.open;
  return (
    <div className="orbiters-mixer__column">
      {/* The learn target is the slider's own box, as the output fader's is: the column spans the rail's
          whole height, and a mapping outline that size would cover the scene. */}
      <div className="orbiters-mixer__fader">
      {sends}
      <div className="orbiters-gain-rail__slider-wrap" {...midi}>
        <AudioSlider
          className="orbiters-gain-rail__slider"
          source={source}
          direction="vert"
          tracking="rel"
          pointerSize={HANDLE_SIZE_PX}
          min={min}
          max={max}
          step={step}
          defaultValue={rest}
          value={value}
          locked={locked}
          onValueChange={handLive}
          onValueCommit={handCommit}
          commitIfUnchanged
          aria-label={label}
        />
      </div>
      </div>
      <LevelReadout
        min={min}
        max={max}
        step={step}
        defaultValue={rest}
        format={formatLevel}
        aria-label={label}
        value={value}
        locked={locked}
        onValueChange={handLive}
        onValueCommit={handCommit}
        onRequestEdit={onRequestEdit}
      />
      <CornerButton
        {...switchMidi}
        className="orbiters-mixer__name"
        kind="toggle"
        layout="inline"
        label={name}
        pressed={!muted}
        onPressedChange={(on) => onMute(!on)}
        aria-label={tr('on', '{{name}} on', { name: nameLabel })}
        title={tr('muteHint', 'On / off · {{mod}}-click: every other back on', { mod: MOD_WORD })}
      />
    </div>
  );
}

/** One send: the Channel's knob, and under it the faders' readout, which opens the numeric keypad. */
function SendRow({ label, control, value, onLive, onCommit, keypadStop, midi }: {
  label: string;
  control: ModulePanelControl;
  /** The knob's MIDI target: its id and the learn mark. */
  midi: Record<string, string>;
  value: number;
  onLive(db: number): void;
  onCommit(db: number): void;
  /** Where the row leaves its keypad's stop, so a hand on the knob ends a ramp as one on the readout does. */
  keypadStop(stop: (() => void) | null): void;
}) {
  const { min, max, step, rest } = SEND_RANGE;
  const keypad = useLevelKeypad({ title: label, min, max, step, defaultValue: rest, value, onLive, onCommit });
  useEffect(() => {
    keypadStop(keypad.stop);
    return () => keypadStop(null);
  }, [keypad.stop, keypadStop]);
  const handLive = useCallback((db: number) => { keypad.stop(); onLive(within(SEND_RANGE, db)); }, [keypad, onLive]);
  const handCommit = useCallback((db: number) => { keypad.stop(); onCommit(within(SEND_RANGE, db)); }, [keypad, onCommit]);
  return (
    <span className="orbiters-mixer__send" title={label}>
      <span {...midi}>
        <ModuleKnob control={control} size={SEND_KNOB_PX} />
      </span>
      <LevelReadout
        min={min}
        max={max}
        step={step}
        defaultValue={rest}
        format={formatLevel}
        aria-label={label}
        value={value}
        onValueChange={handLive}
        onValueCommit={handCommit}
        onRequestEdit={keypad.open}
      />
    </span>
  );
}

/**
 * A World dimension's sends, one row per Moon dimension that is on (top to bottom: I, II, III): the
 * Channel's own knobs (`sendI`…) as the module's panel builds them, each with its readout.
 */
function SendKnobs({ dimension, moonIds, onSend, midi }: {
  dimension: MixDimension;
  moonIds: readonly DimensionId[];
  onSend(dimension: MixDimension, key: string, db: number, commit: boolean): void;
  midi(moonId: DimensionId): Record<string, string>;
}) {
  // The latest of what the knobs write through, read when they write: the panel below is rebuilt only
  // when the sends drawn change, not on every other level that moves in the mix.
  const latest = useRef({ dimension, onSend });
  latest.current = { dimension, onSend };
  const stops = useRef(new Map<string, () => void>());
  const sendsKey = JSON.stringify(dimension.sends ?? {});
  const moonKey = moonIds.join(' ');
  const controls = useMemo(() => {
    const ids = (moonKey ? moonKey.split(' ') : []) as DimensionId[];
    // A hand on a knob ends a keypad ramp on its send first, so a late frame can't land over it.
    const write = (key: string, value: number | string, commit: boolean) => {
      stops.current.get(key)?.();
      latest.current.onSend(latest.current.dimension, key, Number(value), commit);
    };
    const group = modulePanelProps(CHANNEL, JSON.parse(sendsKey) as Record<string, number>, {
      context: { body: 'world', moonDimensions: ids },
      onParamChange: (key, value) => write(key, value, false),
      onParamCommit: (key, value) => write(key, value, true),
      skipScreen: true,
    }).groups[0];
    return ids.map((moonId) => ({ moonId, control: group?.controls.find((c) => c.id === sendKey(moonId)) }));
  }, [sendsKey, moonKey]);
  const keypadStops = useMemo(() => new Map(moonIds.map((moonId) => [moonId, (stop: (() => void) | null) => {
    if (stop) stops.current.set(sendKey(moonId), stop);
    else stops.current.delete(sendKey(moonId));
  }] as const)), [moonIds]);
  const moon = BODY_LABEL.moon();
  return (
    <div className="orbiters-mixer__sends" role="group" aria-label={tr('sends', 'Sends to the Moon')}>
      {controls.map(({ moonId, control }) => control && (
        <SendRow
          key={moonId}
          label={tr('send', 'Dimension {{from}} send to {{moon}} {{to}}', { from: dimension.id, moon, to: moonId })}
          control={control}
          value={dimension.sends?.[sendKey(moonId)] ?? SEND_RANGE.rest}
          onLive={(db) => onSend(dimension, sendKey(moonId), db, false)}
          onCommit={(db) => onSend(dimension, sendKey(moonId), db, true)}
          keypadStop={keypadStops.get(moonId)!}
          midi={midi(moonId)}
        />
      ))}
    </div>
  );
}

/** Which Moon dimension each row of sends goes to, said once: above the World's own fader, row for row. */
function SendLegend({ moonIds }: { moonIds: readonly DimensionId[] }) {
  const MoonGlyph = BODY_GLYPH.moon;
  return (
    <div className="orbiters-mixer__sends" aria-hidden="true">
      {moonIds.map((moonId) => (
        <span key={moonId} className="orbiters-mixer__send orbiters-mixer__send-legend">
          <MoonGlyph size={12} />
          <span>{moonId}</span>
        </span>
      ))}
    </div>
  );
}

/**
 * The mixer's toggle, in the rail, and its overlay, which opens to the rail's left; the rail's own fader
 * is the last column, labelled with the Star by the toggle while the overlay is open. Nothing is drawn
 * while no body has a dimension running.
 */
/** True while something that just went away still fades out: `on`, then MIXER_FADE_MS more (none with reduced motion). */
export function useFadingOut(on: boolean): boolean {
  const [fading, setFading] = useState(false);
  const was = useRef(on);
  useEffect(() => {
    const closed = was.current && !on;
    was.current = on;
    if (!closed || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setFading(false);
      return undefined;
    }
    setFading(true);
    const timer = setTimeout(() => setFading(false), MIXER_FADE_MS);
    return () => clearTimeout(timer);
  }, [on]);
  return fading;
}

/**
 * The room the mixer has: from its right edge (held beside the output fader) to the view rail on the
 * left, written on it as `--orb-mixer-max`. Past that its faders scroll rather than squeeze or cover
 * the rail's selectors: a World with three dimensions and a Moon with three is nine faders, which a
 * phone, or the Orbiter framed in a page, cannot show at once. Measured, since that room is the play
 * box less two content-sized rails, which CSS has no unit for.
 */
function useMixerRoom(on: boolean, faders: number) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.closest('.orbiters-react-ui');
    if (!on || !el || !box || typeof ResizeObserver === 'undefined') return;
    const rail = box.querySelector('.orbiters-react-ui__view-rail');
    const set = () => {
      const left = rail ? rail.getBoundingClientRect().right : box.getBoundingClientRect().left;
      const room = Math.max(0, Math.floor(el.getBoundingClientRect().right - left - 8));
      el.style.setProperty('--orb-mixer-max', `${room}px`);
      // Only a mixer wider than its room scrolls: a scroller clips its height too, and the sends hang
      // above the faders, so a mixer that fits keeps them unclipped.
      el.toggleAttribute('data-scroll', el.scrollWidth > room + 1);
    };
    set();
    // Scrolled to its end, beside the output: the faders next to it show whole, at their pitch, and the
    // cut falls at the far side, by the view rail, not against the output's own readout.
    el.scrollLeft = el.scrollWidth;
    const ro = new ResizeObserver(set);
    ro.observe(box);
    // The output fader's rail is as wide as its readout ("+0.0 dB", "-12.5 dB"), and the mixer is held
    // from its centre: a new width moves the mixer's edge without the box resizing.
    if (el.parentElement) ro.observe(el.parentElement);
    return () => ro.disconnect();
  }, [on, faders]);
  return ref;
}

export function MixerToggle() {
  const StarGlyph = BODY_GLYPH.star;
  // The frame owns it: open, the mixer takes the centre (PlayFrame).
  const [open, setOpen] = useMixerOpen();
  // Closed, it stays a moment while it fades out.
  const closing = useFadingOut(open);
  const rows = useMixRows();
  const mixerRef = useMixerRoom(open || closing, rows.reduce((n, row) => n + 1 + row.dimensions.length, 0));
  const modules = useEngineModules();
  const slots = useStageSlots();
  const mixSwitch = useMixSwitch();

  // A body's level is the Main mix's, which only a Studio's rack holds and runs: without one it isn't set.
  const canSetBody = Boolean(slots?.setLevel);
  const setBody = useCallback((body: MixBody, db: number, commit: boolean) => {
    if (!slots?.setLevel) return;
    slots.setLevel({ body }, db, commit);
    // One play step per gesture, as a dimension's level below.
    modules.setMixerParam(body === 'world' ? 'worldLevel' : 'moonLevel', db, { held: !commit });
  }, [slots, modules]);
  const setDimension = useCallback((body: MixBody, dimension: MixDimension, db: number, commit: boolean) => {
    slots?.setLevel?.({ body, dimension: dimension.id }, db, commit);
    modules.editSlot(dimension.engineId, dimension.slotId, { values: { level: db } }, { held: !commit });
  }, [slots, modules]);
  // A World dimension's send to a Moon dimension: its Channel's value, as any module value from the stage.
  const setSend = useCallback((dimension: MixDimension, key: string, db: number, commit: boolean) => {
    // One writer, as `useSlotWrite`: the Studio's rack (which plays it), or the running voice in play.
    if (slots?.setSlotParams) slots.setSlotParams(dimension.engineId, dimension.slotId, { [key]: db }, commit);
    else modules.editSlot(dimension.engineId, dimension.slotId, { values: { [key]: db } }, { held: !commit });
  }, [slots, modules]);
  // The Moon dimensions that are on: a World dimension sends to each of them.
  const moonKey = rows.find((row) => row.body === 'moon')?.dimensions.map((d) => d.id).join(' ') ?? '';
  const moonIds = useMemo(() => (moonKey ? moonKey.split(' ') : []) as DimensionId[], [moonKey]);

  // Every fader and send knob as a MIDI target, by id: where it is now, what a message sets (a level,
  // live), and how it is landed.
  const targets = useMemo(() => rows.flatMap((row) => {
    const bodyName = BODY_LABEL[row.body]();
    const moonName = BODY_LABEL.moon();
    return [
      // A body's level is set only where a Studio's rack holds the Main mix: elsewhere it isn't a target.
      ...(canSetBody ? [{ id: midiIdOf(row.body), label: bodyName, range: BODY_RANGE[row.body], value: row.level, apply: (db: number, commit: boolean) => setBody(row.body, db, commit) }] : []),
      ...row.dimensions.flatMap((dimension) => [
        {
          id: midiIdOf(row.body, dimension.id),
          label: `${bodyName} ${dimension.id}`,
          range: DIMENSION_RANGE,
          value: dimension.level,
          apply: (db: number, commit: boolean) => setDimension(row.body, dimension, db, commit),
        },
        // A World dimension's sends, one per Moon dimension that is on.
        ...(row.body === 'world' ? moonIds.map((moonId) => ({
          id: sendMidiIdOf(dimension.id, moonId),
          label: `${bodyName} ${dimension.id} → ${moonName} ${moonId}`,
          range: SEND_RANGE,
          value: dimension.sends?.[sendKey(moonId)] ?? SEND_RANGE.rest,
          apply: (db: number, commit: boolean) => setSend(dimension, sendKey(moonId), db, commit),
        })) : []),
      ]),
    ];
  }), [rows, setBody, setDimension, setSend, canSetBody, moonIds]);
  // Every channel's on/off switch, by id: a press flips it (a pad's or key's release does nothing).
  const switches = useMemo(() => rows.flatMap((row) => {
    const bodyName = BODY_LABEL[row.body]();
    return [
      { id: switchMidiIdOf(row.body), label: tr('on', '{{name}} on', { name: bodyName }), muted: row.muted, flip: (muted: boolean) => mixSwitch({ kind: 'mute', body: row.body, on: muted }) },
      ...row.dimensions.map((dimension) => ({
        id: switchMidiIdOf(row.body, dimension.id),
        label: tr('on', '{{name}} on', { name: `${bodyName} ${dimension.id}` }),
        muted: dimension.muted,
        flip: (muted: boolean) => mixSwitch({ kind: 'mute', body: row.body, dimension: dimension.id, on: muted }),
      })),
    ];
  }), [rows, mixSwitch]);
  const switchesRef = useRef(switches);
  switchesRef.current = switches;
  const switchHeld = useRef(new Map<string, boolean>());
  // What each switch was last set to, until the mix renders it: two quick presses flip it twice.
  const switchSent = useRef(new Map<string, boolean>());
  switchSent.current.clear();
  const targetsRef = useRef(targets);
  targetsRef.current = targets;
  // What MIDI set each to, until the mix renders it: an encoder's next click steps from there.
  const setByMidi = useRef(new Map<string, number>());
  setByMidi.current.clear();
  const commitTimer = useRef<{ id: string; db: number; apply: (db: number, commit: boolean) => void; timer: ReturnType<typeof setTimeout> } | null>(null);
  const flush = useCallback(() => {
    const pending = commitTimer.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    commitTimer.current = null;
    // The target as it was when swept: the commit lands even if the overlay's rows have moved on.
    pending.apply(pending.db, true);
  }, []);
  useEffect(() => flush, [flush]);
  const onMidi = useCallback((id: string, value: number) => {
    const toggle = switchesRef.current.find((t) => t.id === id);
    if (toggle) {
      // A press is any value above nothing after nothing: a key's velocity, a pad's or button's 127.
      const down = value > 0;
      const was = switchHeld.current.get(id) ?? false;
      switchHeld.current.set(id, down);
      if (down && !was) {
        const muted = !(switchSent.current.get(id) ?? toggle.muted);
        switchSent.current.set(id, muted);
        toggle.flip(muted);
      }
      return;
    }
    if (commitTimer.current && commitTimer.current.id !== id) flush();
    const target = targetsRef.current.find((t) => t.id === id);
    if (!target) return;
    // A CC (0…127) sweeps the fader's own range, floor to top: the same dB the slider is in.
    const { min, max } = target.range;
    const db = min + (Math.max(0, Math.min(127, value)) / 127) * (max - min);
    setByMidi.current.set(id, db);
    target.apply(db, false);
    if (commitTimer.current) clearTimeout(commitTimer.current.timer);
    commitTimer.current = { id, db, apply: target.apply, timer: setTimeout(flush, MIDI_COMMIT_MS) };
  }, [flush]);
  // Where each is now, so an endless encoder moves it from there.
  const positionOf = useCallback((id: string) => {
    const target = targetsRef.current.find((t) => t.id === id);
    if (!target || target.range.max === target.range.min) return null;
    const value = setByMidi.current.get(id) ?? target.value;
    return (value - target.range.min) / (target.range.max - target.range.min);
  }, []);
  const ids = useMemo(() => [...targets.map((t) => t.id), ...switches.map((t) => t.id)], [targets, switches]);
  const { domProps } = useValueTargets(ids, onMidi, positionOf);

  // No body running, no faders and no toggle: the mixer closes, or the frame would keep its room.
  useEffect(() => {
    if (!rows.length && open) setOpen(false);
  }, [rows.length, open, setOpen]);

  if (!rows.length) return null;

  return (
    <>
      <CornerButton
        kind="toggle"
        layout="inline"
        // Open, the toggle is the last column's label: the rail's fader is the output, after the Star, so
        // it carries the Star's glyph as the other columns carry their bodies'.
        label={open ? <StarGlyph size={16} /> : tr('open', 'MIX')}
        pressed={open}
        onPressedChange={setOpen}
        aria-label={tr('title', 'Mixer')}
      />
      {!open && !closing && (
        // Closed, the controls' anchors keep their mappings answering, but nothing is learned on them:
        // the mixer is opened to learn one (learn mode on a hidden fader is just confusing).
        <CollapsedMidiAnchors
          className="orbiters-mixer__anchors"
          learnable={false}
          items={[...targets, ...switches].map((t) => ({ componentId: t.id, label: t.label, midiProps: domProps(t.id) }))}
        />
      )}
      {(open || closing) && (
        <div ref={mixerRef} className={`orbiters-mixer${open ? '' : ' is-closing'}`} data-ui-interactive role="group" aria-label={tr('title', 'Mixer')} inert={!open}>
          {rows.map((row) => {
            const bodyName = BODY_LABEL[row.body]();
            const Glyph = BODY_GLYPH[row.body];
            return (
              <div key={row.body} className="orbiters-mixer__group" role="group" aria-label={bodyName}>
                <LevelFader
                  label={tr('bodyLevel', '{{body}} level', { body: bodyName })}
                  name={<Glyph size={16} />}
                  nameLabel={bodyName}
                  muted={row.muted}
                  onMute={(muted) => mixSwitch({ kind: 'mute', body: row.body, on: muted })}
                  value={row.level}
                  range={BODY_RANGE[row.body]}
                  meter={row.body}
                  midi={canSetBody ? domProps(midiIdOf(row.body)) : {}}
                  switchMidi={domProps(switchMidiIdOf(row.body))}
                  locked={!canSetBody}
                  onLive={(db) => setBody(row.body, db, false)}
                  onCommit={(db) => setBody(row.body, db, true)}
                  sends={row.body === 'world' && moonIds.length > 0 ? <SendLegend moonIds={moonIds} /> : undefined}
                />
                {row.dimensions.map((dimension) => (
                  <LevelFader
                    key={dimension.id}
                    label={tr('dimensionLevel', '{{body}} dimension {{id}} level', { body: bodyName, id: dimension.id })}
                    name={dimension.id}
                    nameLabel={`${bodyName} ${dimension.id}`}
                    muted={dimension.muted}
                    onMute={(muted) => mixSwitch({ kind: 'mute', body: row.body, dimension: dimension.id, on: muted })}
                    value={dimension.level}
                    range={DIMENSION_RANGE}
                    meter={dimension.engineId}
                    midi={domProps(midiIdOf(row.body, dimension.id))}
                    switchMidi={domProps(switchMidiIdOf(row.body, dimension.id))}
                    onLive={(db) => setDimension(row.body, dimension, db, false)}
                    onCommit={(db) => setDimension(row.body, dimension, db, true)}
                    sends={row.body === 'world' && moonIds.length > 0
                      ? <SendKnobs dimension={dimension} moonIds={moonIds} onSend={setSend} midi={(moonId) => domProps(sendMidiIdOf(dimension.id, moonId))} />
                      : undefined}
                  />
                ))}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
