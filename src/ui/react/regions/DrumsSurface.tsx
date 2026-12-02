/**
 * @file src/ui/react/regions/DrumsSurface.tsx
 * @description A Drum Sequencer's editor, from its slot: the design library's drum sequencer (the
 * module body in the Studio's drawer, the play surface on the instrument's surface), one state.
 *
 * It edits the slot's values and its beats. In the Studio they go into the rack it saves, one gesture
 * one undo step (the stage's `setSlotParams` / `setSlotPattern`, or the drawer's own handlers); in
 * play, into the running voice for the session. What lights up is what the player plays: the step and
 * the voices struck come back from the note layer (`drumsReading`), the mutes in force with them.
 *
 * A beat switch writes its anchors with it, on the Orbiter's launch grid (SPEC §3.6): the new beat
 * starts on the grid's next boundary counted from beat 0, so every peer of a room switches on the
 * same step. A strip rising off zero writes where it rose (Beat roll loops from there).
 */
import * as React from 'react';
import {
  DrumSequencerScreen, DrumSequencerSurface, type DrumSequencerControl, type DrumSequencerProps, type DrumSequencerView, type DrumVoice,
} from 'plantasia.space-design/react/module-components';
import { launchGridBarsOf } from '../../../sync/launchGridNames';

import { useEngineDeck, useEngineModules, useEngineVoiceId } from '../engine/EngineContext';
import { useValueTargets } from '../parameters';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { listParams } from '../../../audio/modules/schema';
import { emitSurfaceNote, type SurfaceNoteEvent } from '../../../input/surfaceNotes';
import { withHeardHit } from '../../../audio/modules/midi-effects/drumSequencer/v1/recordHit';
import { heardBeats } from '../../../voice/recParts';
import { tonalityIntervals, type Tonality } from '../../../sync/tonality';
import type { EngineModules, EngineModuleSlot } from '../engine/engineTypes';
import { useSourceTonality } from './screenFeeds';
import { useRoomLockdown } from '../../../room/useRoomLockdown';
import { launchGridPresets } from './launchGridPresets';
import { defineDeckView, deckViewKey, deckViewOf, useDeckView } from './deckView';
import {
  DEFAULT_PATTERN, DRUM_FX, MAX_VOICES, ROLL_RATES, nextLaunchStep, voiceKey, type DrumFx,
} from '../../../audio/modules/midi-effects/drumSequencer/v1/drums';
import type { DrumPattern, ParamValues, SlotPattern } from '../../../rack/types';
import { useSurfaceShift } from './surfaceShift';
import { drumPatternOf } from '../../../rack/slotPattern';
import { useGenerator, useSlotWrite } from './generatorSlot';
import { useStageSlots } from './stageSlots';
import { isArmed, slotArm, useRec, useRecFocus, type RecModules } from './useRec';
import { DRUM_SEQUENCER_ID } from '../../../rack/drumPattern';
import { useSourceKeyNames } from './useKeyNames';
import { useStageSize } from './stageSize';
import { slotIsOff } from '../../../audio/modules/power';

type Values = Record<string, number | string>;

/** How often the editor reads the player: often enough for a sixteenth's playhead, only while it runs. */
const READ_MS = 40;
/** How long a struck voice lights its pad. */
const FLASH_MS = 110;

/** The launch grid's presets in bars, as the header's picker offers them (none is not offered in a room). */
function useLaunchGrid(deck: DrumsSource['deck']) {
  const inRoom = useRoomLockdown();
  const read = React.useCallback(() => Number(deck.read().launchGridBars) || 0, [deck]);
  const [bars, setBars] = React.useState(read);
  const [meter, setMeter] = React.useState(() => deck.read().meter);
  React.useEffect(() => {
    setBars(read());
    setMeter(deck.read().meter);
    return deck.subscribe((reason) => {
      if (reason === 'launch-grid') setBars(read());
      if (reason === 'meter') setMeter(deck.read().meter);
    });
  }, [deck, read]);
  const presets = React.useMemo(() => launchGridPresets(inRoom).map((p) => ({ id: p.id, label: p.label, bars: launchGridBarsOf(p.id, meter) ?? 0 })), [inRoom, meter]);
  const index = Math.max(0, presets.reduce((best, p, i) => (Math.abs(p.bars - bars) < Math.abs(presets[best].bars - bars) ? i : best), 0));
  return { bars, presets, index, set: (i: number) => deck.setLaunchGridBars(presets[i]?.bars ?? 1) };
}

/** The voice's transport and the player's reading, re-read while the transport runs. */
function useDrumsFeed(modules: DrumsSource['modules'], dimensionId: string | undefined) {
  const read = React.useCallback(() => {
    const time = modules.musicalTime();
    const reading = dimensionId ? modules.drumsReading(dimensionId) : null;
    return { time, reading };
  }, [modules, dimensionId]);
  const [feed, setFeed] = React.useState(read);
  React.useEffect(() => {
    let last = read();
    setFeed(last);
    const timer = setInterval(() => {
      const next = read();
      const moved = next.reading !== last.reading || next.time?.running !== last.time?.running
        || (next.time?.running && Math.floor((next.time.beats ?? 0) * 4) !== Math.floor((last.time?.beats ?? 0) * 4))
        || next.time?.tempoBpm !== last.time?.tempoBpm;
      // A flash fades with no new reading: re-render once when it ends.
      const fading = !!last.reading && performance.now() - last.reading.at < FLASH_MS + READ_MS;
      if (!moved && !fading) return;
      last = next;
      setFeed(next);
    }, READ_MS);
    return () => clearInterval(timer);
  }, [read]);
  return feed;
}

/** A switch's value: 'on' (or 1, as older racks hold a mute). */
const isOn = (value: unknown) => value === 'on' || value === 1;

/** The grid a Shift-tap waits for: none where one is set (at once), a bar where there is none. */
const shiftGrid = (gridBars: number) => (gridBars > 0 ? 0 : 1);

const position = (step: number) => `${Math.floor(step / 16) + 1}.${Math.floor((step % 16) / 4) + 1}.${(step % 4) + 1}`;

export interface DrumsEditorSource {
  /** The voice dimension running the slot (none while it is off: no reading). */
  dimensionId?: string;
  /** The slot: its voices are named by the instrument its keys reach. */
  slotId: string;
  moduleId: string;
  params: Values | undefined;
  pattern: DrumPattern | undefined;
  /** Values: `commit` ends a gesture (one undo step); the moves before it are its preview. */
  writeValues(changes: Values, commit: boolean): void;
  writePattern(pattern: DrumPattern): void;
}

/**
 * What the editor reads and plays through: the Studio voice's engine, or a standalone chain (the module
 * frame), which has no Orbiter around it.
 */
export interface DrumsSource {
  voiceId: string | null;
  modules: Pick<EngineModules, 'subscribe' | 'getChains' | 'musicalTime' | 'drumsReading'> & RecModules;
  deck: {
    read(): { tonality: Tonality; launchGridBars: number; meter?: string };
    subscribe(listener: (reason: string | null) => void): () => void;
    setLaunchGridBars(bars: number): void;
  };
  /** A pad's note, into the slot's chain. */
  note(event: Omit<SurfaceNoteEvent, 'voiceId'>): void;
}

/** The voice's engine as the editor's source: a pad's note is a surface note of this voice. */
function useEngineDrumsSource(): DrumsSource {
  const voiceId = useEngineVoiceId();
  const modules = useEngineModules();
  const deck = useEngineDeck();
  return React.useMemo(() => ({ voiceId, modules, deck, note: (event) => emitSurfaceNote({ ...event, voiceId }) }), [voiceId, modules, deck]);
}

/** The editor's props from a Drum Sequencer slot: what both the drawer and the surface draw. */
export function useDrumsEditor(slot: DrumsEditorSource): DrumSequencerProps {
  return useSourceDrumsEditor(useEngineDrumsSource(), slot);
}

/** As `useDrumsEditor`, over a given source. */
export function useSourceDrumsEditor(source: DrumsSource, { dimensionId, slotId, moduleId, params, pattern, writeValues, writePattern }: DrumsEditorSource): DrumSequencerProps {
  const { voiceId, modules } = source;
  const { name } = useSourceKeyNames(modules, source.deck, dimensionId, slotId);
  const grid = useLaunchGrid(source.deck);
  const inRoom = useRoomLockdown();
  // Shift is the Orbiter's: one state for every surface (its key, its button left on).
  const surfaceShift = useSurfaceShift();
  const { time, reading } = useDrumsFeed(modules, dimensionId);
  const definition = MODULE_CATALOG.get(moduleId);
  // The slot's values: the module's defaults, then what the slot holds.
  const values = React.useMemo<Values>(() => ({
    ...Object.fromEntries(definition ? listParams(definition.manifest).map(({ param }) => [param.key, param.default]) : []),
    ...params,
  }), [definition, params]);
  const num = (key: string) => Number(values[key]) || 0;
  const pads = num('pads') <= 8 ? 8 : 16;

  const running = !!time?.running;
  const step = (time?.beats ?? 0) * 4;
  const beat = Math.round(num('beat')) || 1;
  const beatAt = num('beatAt');
  // The beat playing now and its anchor; a switch waiting for the grid shows as queued. The player
  // says which plays (inside a loop the beat folds back, so the step alone can't); before its first
  // reading, the anchors do.
  const prev = { beat: Math.round(num('beatPrev')) || 1, at: num('beatPrevAt') };
  const waiting = running && (reading ? reading.beat !== beat && reading.beat === prev.beat : beatAt > step);
  const playing = waiting ? prev : { beat, at: beatAt };
  const loop = running && time?.loop && time.loop.end > time.loop.start ? { start: time.loop.start * 4, end: time.loop.end * 4 } : null;

  const voices = React.useMemo<DrumVoice[]>(() => Array.from({ length: MAX_VOICES }, (_, v) => {
    const muted = isOn(values[voiceKey('mute', v)]);
    const inForce = reading ? ((reading.mutes >>> v) & 1) === 1 : muted;
    return {
      name: name(num(voiceKey('note', v))).short,
      silent: name(num(voiceKey('note', v))).silent,
      note: num(voiceKey('note', v)),
      gate: num(voiceKey('gate', v)),
      level: num(voiceKey('level', v)),
      muted,
      mutePending: running && muted !== inForce,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- num reads `values`
  }), [values, reading, running, name]);

  const onBeatPick = (next: number, shift = false) => {
    // Tapping the beat that plays (a queued switch's too) takes the switch back.
    if (next === playing.beat) {
      writeValues({ beat: playing.beat, beatAt: playing.at }, true);
      return;
    }
    // Stopped, at once from the next whole step; playing, on the launch grid's next boundary (inside
    // a loop, past its end, the wrap). Shift inverts the wait: at once where a grid is set, on the next
    // bar where there is none.
    const boundary = running ? nextLaunchStep(step, shift ? shiftGrid(grid.bars) : grid.bars, time?.bar) : Math.ceil(step - 1e-9);
    const at = loop && boundary >= loop.end ? loop.start : boundary;
    writeValues({ beatPrev: playing.beat, beatPrevAt: playing.at, beat: next, beatAt: at }, true);
  };

  const strips = [1, 2].map((n) => ({
    type: (DRUM_FX as readonly string[]).includes(String(values[`fx${n}Type`])) ? values[`fx${n}Type`] as DrumFx : DRUM_FX[0],
    amount: num(`fx${n}Amount`),
  })) as [{ type: DrumFx; amount: number }, { type: DrumFx; amount: number }];

  // Armed per Orbiter (its own REC), dimension and slot (its Arm is in the header, beside its power); it
  // records while REC is on.
  const arm = slotArm(dimensionId, { slotId, moduleId: DRUM_SEQUENCER_ID });
  const rec = useRec(modules);
  useRecFocus(arm, modules);
  const armed = isArmed(rec, arm);
  const record = armed && rec.on;
  // A recorded hit lands in the beat heard, at its step and how far off it (the offset), with the
  // strike's velocity and the tune it played; onto the pattern as the last write left it (hits come
  // faster than renders).
  const written = React.useRef<{ from: DrumPattern | undefined; pattern: DrumPattern }>({ from: pattern, pattern: pattern ?? DEFAULT_PATTERN });
  if (written.current.from !== pattern) written.current = { from: pattern, pattern: pattern ?? DEFAULT_PATTERN };
  /** `pattern` with a hit at `heard` (steps from beat 0, as heard): in the beat that sounds. */
  const withHit = (pattern: DrumPattern, heard: number, voice: number, strike: number, tune: number, ratchet = 1): DrumPattern =>
    withHeardHit(pattern, latest.current.values as ParamValues, latest.current.reading?.beat, heard, voice, strike, tune, ratchet);
  const commitHits = (next: DrumPattern) => {
    written.current.pattern = next;
    // A take's hits are held until REC goes off: one undo step (in the Studio, into its rack).
    if (dimensionId && modules.recordPattern) modules.recordPattern(dimensionId, slotId, next);
    else writePattern(next);
  };
  /** The transport now, in steps: as it plays, and as it is heard (the output's latency later). */
  const nowSteps = () => {
    const t = modules.musicalTime();
    if (!t?.running) return null;
    return { playing: t.beats * 4, heard: heardBeats(t.beats, t) * 4 };
  };
  // Pads held while recording with Roll on: their roll strikes are written when they come up, one per
  // tick of the roll rate the player struck (from beat 0, as it rolls), in one write.
  const rolling = React.useRef(new Map<string, { voice: number; strike: number; tune: number; from: number }>());
  const recordRoll = (id: string) => {
    const held = rolling.current.get(id);
    rolling.current.delete(id);
    const now = nowSteps();
    if (!held || !now) return;
    const every = ROLL_RATES[Math.max(0, Math.min(ROLL_RATES.length - 1, Math.round(Number(latest.current.values.rollRate) || 0)))]?.steps ?? 1;
    const lag = now.playing - now.heard;
    // Faster than a step (1/32): one hit a step, ratcheted, as the grid holds no half steps; from the
    // step its first roll strike falls in (a press in a step's second half rolls from the next).
    const tick = Math.max(1, every);
    const ratchet = every < 1 ? Math.round(1 / every) : 1;
    const first = (Math.floor(held.from / every + 1e-9) + 1) * every;
    let next = written.current.pattern;
    // At most 8 bars of steps: a pad left down does not fill the pattern.
    for (let k = Math.floor(first / tick + 1e-9), n = 0; k * tick < now.playing && n < 128; k += 1, n += 1) {
      next = withHit(next, k * tick - lag, held.voice, held.strike, held.tune, ratchet);
    }
    if (next !== written.current.pattern) commitHits(next);
  };

  // The Tunings pads step through the Orbiter's key and scale (no scale: semitones).
  const tonality = useSourceTonality(true, source.deck);
  const scale = React.useMemo(() => {
    const steps = tonalityIntervals(tonality);
    return steps ? steps.intervals.map((interval) => (steps.root + interval) % 12) : null;
  }, [tonality]);

  const heldPads = React.useRef(new Map<string, { id: string; key: number }>());
  const onPadNote: DrumSequencerProps['onPadNote'] = ({ id, key, velocity, down, voice, tune, strike }) => {
    const held = heldPads.current.get(id);
    if (held) {
      heldPads.current.delete(id);
      source.note({ type: 'off', id: held.id, pitch: held.key, velocity: 0, time: 0, source: 'keyboard' });
    }
    if (rolling.current.has(id)) recordRoll(id);
    if (!down) return;
    if (record) {
      const now = nowSteps();
      if (now) {
        commitHits(withHit(written.current.pattern, now.heard, voice, strike, tune));
        if (values.roll === 'on') rolling.current.set(id, { voice, strike, tune, from: now.playing });
      }
    }
    const note = { id: `drum-${id}-${Date.now().toString(36)}`, key };
    heldPads.current.set(id, note);
    // The key says which voice, the tune how far from its own pitch: a kit keeps its drum, a synth moves the key.
    source.note({ type: 'on', id: note.id, pitch: key, velocity, time: 0, source: 'keyboard', ...(tune ? { tune } : null) });
  };
  // A note played into the dimension from anywhere else (a MIDI keyboard, the computer keys) is the
  // voice's REC to place (recorder.ts): the pads' own notes are written here.
  // Held pads let go when the voice goes, never when the source object is handed out again.
  const sendNote = React.useRef(source.note);
  sendNote.current = source.note;
  React.useEffect(() => () => {
    heldPads.current.forEach((note) => sendNote.current({ type: 'off', id: note.id, pitch: note.key, velocity: 0, time: 0, source: 'keyboard' }));
    heldPads.current.clear();
  }, [voiceId]);

  // Latch let go by something other than its button (a toggle): the strip falls back to 0, as when
  // a hand lets go of it unlatched.
  const latches = [isOn(values.fx1Latch), isOn(values.fx2Latch)] as const;
  const latchWas = React.useRef(latches);
  React.useEffect(() => {
    const was = latchWas.current;
    latchWas.current = latches;
    const off = ([0, 1] as const).filter((i) => was[i] && !latches[i] && num(`fx${i + 1}Amount`) > 0);
    if (off.length) writeValues(Object.fromEntries(off.map((i) => [`fx${i + 1}Amount`, 0])), true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on a latch's change only
  }, [latches[0], latches[1]]);

  // Each voice lit for its own strike's flash.
  const now = performance.now();
  const lit = reading && now - reading.at < FLASH_MS ? reading.hits.filter((_, i) => now - (reading.hitAt?.[i] ?? reading.at) < FLASH_MS) : undefined;
  // What a gesture's handlers read when they run, rather than when it started.
  const latest = React.useRef({ values, step, reading });
  latest.current = { values, step, reading };

  // While a beat or a mute waits for the launch grid: the beats left (a boundary past the loop's end
  // is the wrap), counted down on its pad as Play counts in.
  let queuedBeats: number | null = null;
  if (running && grid.bars > 0 && (waiting || voices.some((v) => v.mutePending))) {
    // A mute latches on the grid's next boundary; inside a loop, one past its end is the wrap.
    const next = nextLaunchStep(step, grid.bars, time?.bar);
    const boundary = waiting ? beatAt : loop && next >= loop.end ? loop.start : next;
    const left = boundary >= step ? boundary - step : loop ? loop.end - step + boundary - loop.start : -1;
    if (left >= 0) queuedBeats = Math.max(1, Math.ceil(left / 4 - 1e-9));
  }

  return {
    pads,
    pattern: pattern ?? DEFAULT_PATTERN,
    onPatternCommit: writePattern,
    beat: waiting ? playing.beat : beat,
    queuedBeat: waiting ? beat : null,
    queuedBeats,
    onBeatPick,
    voices,
    onVoiceChange: (v, field, value, commit) => writeValues({ [voiceKey(field, v)]: value }, commit),
    onMuteChange: (v, muted, shift = false) => {
      // A mute waits for the launch grid (the player latches it). Tapped with Shift, it says where it
      // takes hold instead, written before it: now, or the next bar where there is no grid. A plain tap
      // clears what a shifted one left. In a room a plain tap says its boundary too: each peer's player
      // would else latch it on its own next one, and a peer that hears it late on the one after.
      const now = modules.musicalTime();
      const at = (shift || inRoom) && now?.running ? nextLaunchStep(now.beats * 4, shift ? shiftGrid(grid.bars) : grid.bars, now.bar) : -1;
      writeValues({
        ...(at >= 0 || Number(latest.current.values.muteAt ?? -1) >= 0 ? { muteAt: at } : {}),
        ...(v === null
          ? Object.fromEntries(Array.from({ length: 2 * pads }, (_, i) => [voiceKey('mute', i), 'off']))
          : { [voiceKey('mute', v)]: muted ? 'on' : 'off' }),
      }, true);
    },
    swing: num('swing'),
    human: num('human'),
    roll: values.roll === 'on',
    onRollChange: (roll) => writeValues({ roll: roll ? 'on' : 'off' }, true),
    beatRoll: values.beatRoll === 'on',
    // Beat roll repeats from the step it went on: every peer rolls the same slice.
    onBeatRollChange: (on) => writeValues(on ? { beatRoll: 'on', beatRollAt: Math.floor(latest.current.step) } : { beatRoll: 'off' }, true),
    rollRate: Math.round(num('rollRate')),
    tuneBase: num('tuneBase'),
    tuneSpread: num('tuneSpread') || 1,
    scale,
    onValueChange: (field, value, commit) => writeValues({ [field]: value }, commit),
    strips,
    latch: [isOn(values.fx1Latch), isOn(values.fx2Latch)],
    armed,
    recording: rec.on,
    onLatchChange: (i, on) => writeValues({ [`fx${i + 1}Latch`]: on ? 'on' : 'off' }, true),
    onStripTypeChange: (i, type) => writeValues({ [`fx${i + 1}Type`]: type }, true),
    onStripAmountChange: (i, amount, commit) => {
      // Rising off zero, the strip writes where: every peer loops the same slice. Read from the latest
      // values, not this render's: a drag calls the handler it started with, and the amount it saw
      // then (zero) would rewrite the anchor on every move.
      const key = `fx${i + 1}Amount`;
      const rising = !(Number(latest.current.values[key]) > 0) && amount > 0;
      latest.current.values = { ...latest.current.values, [key]: amount };
      writeValues({ [key]: amount, ...(rising ? { [`fx${i + 1}At`]: Math.floor(latest.current.step) } : {}) }, commit);
    },
    euclid: {
      on: values.euclid === 'on',
      voice: Math.max(0, Math.round(num('euclidVoice')) - 1),
      hits: num('euclidHits'),
      rotate: num('euclidRotate'),
      chance: num('euclidChance'),
      mutate: num('euclidMutate'),
    },
    onEuclidChange: (on, voice) => writeValues({ euclid: on ? 'on' : 'off', euclidVoice: voice + 1 }, true),
    launchGrid: { labels: grid.presets.map((p) => p.label), index: grid.index, none: !(grid.bars > 0), onChange: grid.set },
    shift: surfaceShift.on,
    onShiftToggle: surfaceShift.toggle,
    transport: { playing: running, tempo: time?.tempoBpm ?? 120, position: position(Math.max(0, Math.floor(step))) },
    playhead: running && reading && reading.step >= 0 ? reading.step : null,
    lit,
    onPadNote,
  };
}

/** Writes nothing: a screen only reads. */
const READ_ONLY = () => {};

/**
 * A slot's beats, written: in the Studio into the rack it saves (one edit, one undo step), in play into
 * the running voice for the session.
 */
function usePatternWrite(dimensionId: string | undefined, slotId: string | undefined) {
  const modules = useEngineModules();
  const slots = useStageSlots();
  return React.useCallback((pattern: DrumPattern) => {
    if (!dimensionId || !slotId) return;
    if (slots?.setSlotPattern) slots.setSlotPattern(dimensionId, slotId, pattern, true);
    else modules.editSlot(dimensionId, slotId, { pattern });
  }, [dimensionId, slotId, slots, modules]);
}

/**
 * A Drum Sequencer's screen on its own, wherever a module's screen shows (play's monitor, the Visual
 * step): the playing beat's rows and, while its dimension runs, the playhead. `editable`, its corners
 * and cells act (the beats, Swing, the FX strips, a hit, a mute) and write into the running voice, as
 * the play surface does; else it only reads.
 */
export function DrumsScreen({ slot, dimensionId, editable = false, bare = false }: {
  slot: { slotId: string; moduleId: string; params?: Readonly<Record<string, unknown>>; pattern?: SlotPattern | null; bypass?: number };
  /** The voice dimension running it; without one (the Visual step) it shows the beat at rest. */
  dimensionId?: string;
  editable?: boolean;
  /** Drawn over the scene (play's monitor): no fill of its own, see-through as the other screens there. */
  bare?: boolean;
}) {
  // Off, it stays editable as the play surface does: a beat made while off plays when it comes back on.
  const edits = editable && !!dimensionId;
  const generator = React.useMemo(() => (edits && dimensionId ? { dimensionId, slot: slot as EngineModuleSlot } : null), [edits, dimensionId, slot]);
  const writeValues = useSlotWrite(generator);
  const write = usePatternWrite(dimensionId, slot.slotId);
  const drums = useDrumsEditor({ dimensionId, slotId: slot.slotId, moduleId: slot.moduleId, params: slot.params as Values | undefined, pattern: drumPatternOf(slot.pattern), writeValues: edits ? writeValues : READ_ONLY, writePattern: edits ? write : READ_ONLY });
  const handlers = edits ? drums : { ...drums, onBeatPick: undefined, onMuteChange: undefined, onValueChange: undefined, onStripTypeChange: undefined, onStripAmountChange: undefined, onLatchChange: undefined };
  const screen = <DrumSequencerScreen {...handlers} onPatternCommit={edits ? write : undefined} bypassed={slotIsOff(slot)} bare={bare} />;
  // Over the scene a screen that takes taps says so, as the other surfaces do.
  return edits ? <div data-ui-interactive>{screen}</div> : screen;
}

/** The surface's controls hardware MIDI can learn (the lib's ids), for 8 or 16 pads. */
const midiTargets = (pads: number): string[] => [
  ...Array.from({ length: pads }, (_, k) => `pad.${k + 1}`),
  'fn.voices', 'fn.beats', 'fn.steps', 'fn.tunings', 'fn.mutes', 'roll', 'bank', 'shift', 'page.prev', 'page.next',
  'soft.1', 'soft.2', 'soft.3', 'soft.4', 'softKey', 'swing',
  'fx1.type', 'fx1.amount', 'fx1.latch', 'fx2.type', 'fx2.amount', 'fx2.latch',
  'euclid', 'gen.hits', 'gen.rotate', 'gen.mutate', 'apply', 'mutate', 'undo',
].map((id) => `drums.${id}`);

/**
 * What the surface shows (its pad function, bank, page, voice, Euclid view and open tab): everyone
 * watching the deck sees the same, since each one changes what a pad press does. Held whole, so the
 * sequencer never shows a field of its own that the room did not take.
 */
const DRUMS_VIEW = defineDeckView('drums-view', (value) => readDrumsView(value) !== null);
const DRUMS_VIEW_DEFAULT: DrumSequencerView = { fn: 'voices', euclid: false, bank: 0, page: 0, voice: 0, tab: 'fx' };
const FUNCTIONS = new Set<string>(['voices', 'beats', 'steps', 'tunings', 'mutes']);
const TABS = new Set<unknown>(['knobs', 'gen', 'fx', null]);
const count = (n: unknown, max: number) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= max;

function readDrumsView(raw: string | null): DrumSequencerView | null {
  if (!raw) return null;
  let view: Partial<DrumSequencerView>;
  try { view = JSON.parse(raw); } catch { return null; }
  if (!view || typeof view !== 'object') return null;
  const { fn, euclid, bank, page, voice, tab } = view;
  if (!FUNCTIONS.has(fn as string) || typeof euclid !== 'boolean' || !count(bank, 1) || !count(page, 64) || !count(voice, 63) || !TABS.has(tab)) return null;
  return { fn: fn as DrumSequencerView['fn'], euclid, bank: bank as number, page: page as number, voice: voice as number, tab: tab as DrumSequencerView['tab'] };
}

function useDrumsView(dimensionId: string | undefined, slotId: string): [DrumSequencerView, (change: Partial<DrumSequencerView>) => void] {
  const voiceId = useEngineVoiceId();
  const key = deckViewKey(DRUMS_VIEW, dimensionId, slotId);
  const [raw, set] = useDeckView(voiceId, key);
  // Merged onto what the store holds NOW: one press can report two fields (a function switch closes
  // Euclid), and the second must not be laid over the render's older view.
  const change = React.useCallback((patch: Partial<DrumSequencerView>) => {
    set(JSON.stringify({ ...(readDrumsView(deckViewOf(voiceId, key)) ?? DRUMS_VIEW_DEFAULT), ...patch }));
  }, [set, voiceId, key]);
  const view = React.useMemo(() => readDrumsView(raw) ?? DRUMS_VIEW_DEFAULT, [raw]);
  return [view, change];
}

/**
 * The instrument's surface while a Drum Sequencer leads the chain: its play surface. Its controls are
 * hardware MIDI's to learn (the module in the drawer is the axes' and toggles'): a mapped pad strikes
 * at the note's velocity, a button acts on a press, a knob sweeps. The mappings are the Orbiter's,
 * whichever dimension's Drum Sequencer the surface shows.
 */
export function DrumsSurface({ slotId }: { slotId?: string | null } = {}) {
  const generator = useGenerator(slotId);
  // Its expanded layout from a box wide enough for it; below that, the touch layout.
  const touch = !useStageSize().seqExpanded;
  const write = useSlotWrite(generator);
  const writePattern = usePatternWrite(generator?.dimensionId, generator?.slot.slotId);
  const props = useDrumsEditor({
    dimensionId: generator?.dimensionId,
    slotId: generator?.slot.slotId ?? '',
    moduleId: generator?.slot.moduleId ?? '',
    params: generator?.slot.params,
    pattern: drumPatternOf(generator?.slot.pattern),
    writeValues: write,
    writePattern,
  });
  const control = React.useRef<DrumSequencerControl | null>(null);
  const targets = React.useMemo(() => midiTargets(props.pads), [props.pads]);
  const { domProps, sync } = useValueTargets(targets, (id, value) => control.current?.act(id.slice('drums.'.length), value));
  const targetProps = React.useCallback((id: string) => domProps(`drums.${id}`), [domProps]);
  const [view, onViewChange] = useDrumsView(generator?.dimensionId, generator?.slot.slotId ?? '');
  if (!generator) return null;
  return (
    <div className="orbiters-react-ui__drums-surface" data-ui-interactive>
      <DrumSequencerSurface {...props} view={view} onViewChange={onViewChange} control={control} targetProps={targetProps} onTargetsRendered={sync} device={touch ? 'phone' : 'desktop'} />
    </div>
  );
}
