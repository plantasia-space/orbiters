/**
 * @file src/ui/react/regions/StepsSurface.tsx
 * @description The instrument's surface while a step sequencer leads the chain (Ephemeris), in its
 * two modes. Notes: the design library's StepLanes over the focused dimension's generator, the 16
 * patterns as a numbered strip above, and Euclid on a line of its own beside them: set once, then
 * written into any row by that row's Euclid button, next to its dice. Patterns: the patterns as round pads
 * (the library's PatternPads), tapped to launch on the Orbiter's launch grid; Shift flips what a tap
 * does. Its playing parameters stay under both (Rate, Direction, Gate, Swing, Octave, Keys transpose).
 * The generator's own screen (the Orbit) is drawn large in the play monitor (`GeneratorScreen`): a tap
 * on a day rests it; in Patterns it shows the 16 rings.
 *
 * It edits the slot's values. In the Studio they go into the rack it saves, one gesture one undo
 * step (the stage's `setSlotParams`); in play, into the running voice for the session. What lights up
 * is what the unit plays: the step comes from the voice's beat through the module's own arithmetic
 * (steps.ts), read on the screens' timer.
 */
import * as React from 'react';
import { ClipboardPaste, Copy, SquareArrowDown, SquareX, Undo2 } from 'lucide-react';
import { Word } from './surfaceWord';
import { ModuleScreen, PatternPads, StepLanes, patternPadLook, type StepEuclid, type StepLane } from 'plantasia.space-design/react/module-components';
import { useRecFocus } from './useRec';

import { useEngineModules, useEngineTransport, useEngineVoiceId } from '../engine/EngineContext';
import { useTransport } from '../engine/useSpectrum';
import { useNumericKeyboard } from '../numeric-keyboard/NumericKeyboardProvider';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { notesRoomSeed } from '../../../audio/notes/notesRoom';
import { findParam, listParams } from '../../../audio/modules/schema';
import { moduleScreenProps } from '../../../audio/modules/panel';
import {
  LANES, STEP_COUNT, euclidOf, euclidRow, patternKey, stepEvent, stepNow, stepValue, type LaneId, type StepField,
} from '../../../audio/modules/midi-effects/stepSequencer/v1/steps';
import { launchWords } from '../../../audio/modules/midi-effects/stepSequencer/v1/launch';
import { patternName } from '../../../rack/stepPatterns';
import { useStepPatternsEditor, type StepPatternsEditor } from './stepPatternsEditor';
import { MOD_WORD, ShiftButton, useSurfaceShift } from './surfaceShift';
import { readGeneratorTime, screenOptions, useDeckTonality, useScreenFeeds } from './screenFeeds';
import { useStageSize } from './stageSize';
import { StepsBar } from './StepsBar';
import { useClockSources } from './clockSources';
import { useGenerator, useSlotWrite, type Generator } from './generatorSlot';
import { slotIsOff } from '../../../audio/modules/power';

type Values = Record<string, number | string>;

/** Length lane values as note values, in steps: the lane draws over this list and stores its entries. */
const LENGTHS = [0.25, 0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 16];
const lengthIndex = (steps: number) => Math.max(0, LENGTHS.findIndex((x) => x >= steps - 1e-6));

const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))}`;

/** Each lane: its label, its field, how it draws and reads. */
const LANE_VIEW: readonly { id: LaneId; field: StepField; label: string; min: number; max: number; style?: 'bipolar'; format: (v: number) => string }[] = [
  { id: 'pitch', field: 'note', label: 'Pitch', min: 0, max: 24, format: (v) => `+${Math.round(v)} st` },
  { id: 'oct', field: 'oct', label: 'Octave', min: -3, max: 3, style: 'bipolar', format: (v) => `${signed(v)} oct` },
  { id: 'len', field: 'len', label: 'Length', min: 0, max: LENGTHS.length - 1, format: (v) => `${LENGTHS[Math.round(v)]} steps` },
  { id: 'vel', field: 'vel', label: 'Velocity', min: 1, max: 127, format: (v) => String(Math.round(v)) },
  { id: 'chance', field: 'chance', label: 'Chance', min: 0, max: 100, format: (v) => `${Math.round(v)} %` },
];


/** The 16 patterns as numbers: one tap away while the lanes show. A cell reads its name on hover. */
function PatternStrip({ editor, phone }: { editor: StepPatternsEditor; phone: boolean }) {
  return (
    <div className="orbiters-react-ui__steps-strip" data-phone={phone || undefined} role="group" aria-label="Patterns">
      {editor.view.pads.map((pad) => {
        const name = pad.name ?? patternName(null, pad.number);
        return (
          <button
            key={pad.number} type="button" className={`orbiters-react-ui__steps-strip-cell${pad.state === 'queued' ? ' animate-pulse' : ''}`}
            style={patternPadLook(pad.state)} aria-pressed={pad.state === 'playing'}
            data-hint={`${pad.number} · ${pad.state === 'empty' && !pad.name ? 'Empty' : name} · ${MOD_WORD} + click stores here`}
            aria-label={`${name}${pad.state === 'playing' ? ', plays' : pad.state === 'queued' ? ', waiting' : pad.state === 'empty' ? ', empty' : ''}`}
            onClick={() => editor.pick(pad.number)}
          >
            {pad.number}
          </button>
        );
      })}
    </div>
  );
}

/** "3 Walk up plays, edited · 5 Night bass in 2 beats", and what a tap does where there is room for it. */
function Status({ editor, tap }: { editor: StepPatternsEditor; tap?: string }) {
  return (
    <span className="orbiters-react-ui__steps-status">
      <b>{editor.view.plays}</b>
      {editor.view.waits && ` · ${editor.view.waits}`}
      {tap && ` · Tap launches ${tap}`}
    </span>
  );
}

export function StepsSurface({ slotId }: { slotId?: string | null } = {}) {
  const generator = useGenerator(slotId);
  const modules = useEngineModules();
  // Its expanded layout from a box wide enough for it; below that, the touch layout.
  const touch = !useStageSize().seqExpanded;
  const tonality = useDeckTonality(true);
  const dimensionId = generator?.dimensionId;
  const voice = useEngineVoiceId();
  const generatorSlotId = generator?.slot.slotId;
  const readTime = React.useCallback(() => readGeneratorTime(modules, dimensionId, voice, generatorSlotId), [modules, dimensionId, voice, generatorSlotId]);
  const transport = useTransport(readTime);
  const keypad = useNumericKeyboard();
  // Shown, it is what REC arms when nothing is (its Arm is beside its power, in the title row).
  useRecFocus(dimensionId && generatorSlotId ? { kind: 'steps', dimensionId, slotId: generatorSlotId } : null, modules);
  // The other dimensions Rate can step on.
  const clockSources = useClockSources(dimensionId);

  const definition = generator ? MODULE_CATALOG.get(generator.slot.moduleId) : undefined;
  // What a control does, for the control tooltips: its parameter's description.
  const hint = (key: string) => (definition ? findParam(definition.manifest, key)?.description : undefined);
  // The slot's values: the module's defaults, then what the slot holds.
  const values = React.useMemo<Values>(() => ({
    ...Object.fromEntries(definition ? listParams(definition.manifest).map(({ param }) => [param.key, param.default]) : []),
    ...(generator?.slot.params as Values | undefined),
  }), [definition, generator?.slot.params]);

  const write = useSlotWrite(generator);
  const shift = useSurfaceShift();
  const editor = useStepPatternsEditor(generator, values, transport, write);

  if (!generator) return null;
  // On a phone a tap on a number asks for it on the shared keypad, as everywhere else in play.
  const keyIn = (key: string, title: string, min: number, max: number, value: number) => (touch ? () => keypad.open({
    title, value, min, max, step: 1, interpolate: false,
    onSubmit: ({ targetValue }) => write({ [key]: Math.max(min, Math.min(max, Math.round(targetValue))) }, true),
  }) : undefined);
  const running = !!transport?.running;
  const { s } = stepNow(transport, Number(values.rate));
  // Its place in the chain is the other half of its seed, as the composer numbers it.
  const slotIndex = Math.max(0, (modules.getChains()[generator.dimensionId] ?? []).findIndex((x) => x.slotId === generator.slot.slotId));
  const ev = stepEvent(values, s, { tonality, room: notesRoomSeed(), slot: slotIndex, running, lowestHeld: transport?.lowestHeld ?? null });
  const loop = { start: Math.round(Number(values.start) - 1), length: Math.round(Number(values.length)) };

  // A drawn lane writes only the steps the drawing moved (a length stored off the lane's list stays
  // as it is until drawn). On release it ends the gesture: with nothing new to write, it writes a
  // step back as it is, which closes the undo step the drawing opened.
  const laneWrite = (field: StepField, shown: readonly number[], toStored: (v: number) => number) => (drawn: number[], commit: boolean) => {
    const changes: Values = {};
    drawn.forEach((v, i) => { if (v !== shown[i]) changes[patternKey(field, i)] = toStored(v); });
    if (commit && !Object.keys(changes).length) changes[patternKey(field, 0)] = stepValue(values, field, 0);
    write(changes, commit);
  };
  const lanes: StepLane[] = LANE_VIEW.map((view) => {
    const toStored = view.id === 'len' ? (v: number) => LENGTHS[Math.round(v)] : (v: number) => Math.round(v);
    const shown = Array.from({ length: STEP_COUNT }, (_, i) => {
      const v = stepValue(values, view.field, i);
      return view.id === 'len' ? lengthIndex(v) : v;
    });
    const lane = LANES.find((l) => l.id === view.id)!;
    const own = Math.round(Number(values[lane.length]) || 0);
    const draw = laneWrite(view.field, shown, toStored);
    // Every step at once, one undo step: − / + moves each by one (held at the lane's ends), the dice
    // draws each anew within the lane's range.
    const every = (next: (v: number) => number) => {
      const changes: Values = {};
      shown.forEach((v, i) => { changes[patternKey(view.field, i)] = toStored(Math.max(view.min, Math.min(view.max, next(v)))); });
      write(changes, true);
    };
    return {
      id: view.id, label: view.label, hint: hint(patternKey(view.field, 0)), values: shown, min: view.min, max: view.max, step: 1, style: view.style ?? 'bar', format: view.format,
      isLoop: view.id === 'pitch',
      length: view.id === 'pitch' ? null : own > 0 ? own : null,
      playhead: running ? ev.stored[view.id] : null,
      onValueChange: (drawn) => draw(drawn, false),
      onValueCommit: (drawn) => draw(drawn, true),
      onLengthChange: (length, commit) => write({ [lane.length]: length ?? 0 }, commit),
      onShift: (direction: number) => every((v) => v + direction),
      onRandomize: () => every(() => view.min + Math.floor(Math.random() * (view.max - view.min + 1))),
      onEuclid: () => editor.applyEuclid(view.id),
      onRequestLength: keyIn(lane.length, `${view.label} steps`, 1, STEP_COUNT, view.id === 'pitch' ? loop.length : own || loop.length),
    };
  });

  const footer = <StepsBar values={values} write={write} keyIn={keyIn} hint={hint} phone={touch} sources={clockSources} />;

  const patterns = editor.ui.view === 'patterns';
  const tap = launchWords(transport, shift.on);
  const store = (grow?: boolean) => (
    <Word label="Store" icon={SquareArrowDown} on={editor.storing} phone={touch} grow={grow} onPress={editor.store}
      hint={editor.storing ? 'Stored · tap a pad to keep what plays in that pad too' : `Keep what plays in the playing pattern · then a pad, to keep it in that pad · ${MOD_WORD} + a pad keeps it there at once`} />
  );
  const pads = (grow?: boolean) => (
    <>
      {store(grow)}
      <Word label="Copy" icon={Copy} phone={touch} grow={grow} onPress={editor.copy} hint="Copy the selected pattern" />
      <Word label="Paste" icon={ClipboardPaste} phone={touch} grow={grow} rest={!editor.ui.clip} onPress={editor.paste} hint="Paste into the selected pattern" />
      <Word label="Clear" icon={SquareX} phone={touch} grow={grow} onPress={editor.clear} hint="Empty the selected pattern" />
      <Word label="Undo" icon={Undo2} phone={touch} grow={grow} rest={!editor.ui.undo} onPress={editor.undo} hint="Take the last Store, Paste, Clear, Euclid write or Mutate back" />
    </>
  );
  const modes = (
    <>
      <Word label="Notes" on={!patterns} phone={touch} onPress={() => editor.setView('notes')} hint="Draw the playing pattern's steps, lane by lane" />
      <Word label="Patterns" on={patterns} phone={touch} onPress={() => editor.setView('patterns')} hint="The 16 patterns as pads: launch, store, copy and rename them" />
    </>
  );
  const shiftTitle = 'Shift flips what a tap does: with a launch grid set, at once; with the grid off, on the next bar';
  // The header over the lanes or the pads: the mode switch, then what the mode needs at hand.
  const header = touch ? (
    <>
      <div className="orbiters-react-ui__steps-head" data-phone>
        {modes}
        <span className="orbiters-react-ui__steps-head-end">{patterns ? <ShiftButton phone title={shiftTitle} /> : store()}</span>
      </div>
      {patterns ? <Status editor={editor} tap={tap} /> : <PatternStrip editor={editor} phone />}
    </>
  ) : (
    <div className="orbiters-react-ui__steps-head">
      {modes}
      <span className="orbiters-react-ui__steps-sep" aria-hidden="true" />
      {patterns ? (
        <>
          <ShiftButton title={shiftTitle} />
          <span className="orbiters-react-ui__steps-tap">Tap launches <b>{tap}</b></span>
          <span className="orbiters-react-ui__steps-sep" aria-hidden="true" />
          {pads()}
        </>
      ) : (
        <>
          <span className="orbiters-react-ui__steps-tap">Pattern</span>
          <PatternStrip editor={editor} phone={false} />
          {store()}
        </>
      )}
      <Status editor={editor} />
    </div>
  );
  const body = patterns ? (
    <div className="orbiters-react-ui__steps-pads">
      <PatternPads
        pads={editor.view.pads} columns={touch ? 4 : 8} ring={touch ? 72 : 104} selected={editor.selected}
        onPick={editor.pick} onRename={editor.rename}
      />
      {touch && <div className="orbiters-react-ui__steps-head" data-phone>{pads(true)}</div>}
    </div>
  ) : undefined;

  const euclidNow = euclidOf(values);
  const euclid: StepEuclid = {
    on: euclidNow.on,
    row: euclidRow(values),
    hits: euclidNow.hits,
    rotate: euclidNow.rotate,
    mutate: Math.round(Number(values.euclidMutate) || 0),
    onToggle: (on) => write({ euclid: on ? 'on' : 'off' }, true),
    onHitsChange: (v, commit) => write({ euclidHits: v }, commit),
    onRotateChange: (v, commit) => write({ euclidRotate: v }, commit),
    onMutateChange: (v, commit) => write({ euclidMutate: v }, commit),
    onMutate: editor.mutate,
    onUndo: editor.undo,
    canUndo: !!editor.ui.undo,
    onRequest: {
      hits: keyIn('euclidHits', 'Euclid hits', 0, STEP_COUNT, euclidNow.hits),
      rotate: keyIn('euclidRotate', 'Euclid rotate', 0, STEP_COUNT - 1, euclidNow.rotate),
      mutate: keyIn('euclidMutate', 'Mutate %', 0, 100, Math.round(Number(values.euclidMutate) || 0)),
    },
  };

  return (
    <div className="orbiters-react-ui__steps-surface" data-touch={touch || undefined}>
      <StepLanes
        header={header}
        body={body}
        euclid={euclid}
        onEuclidOn={() => editor.applyEuclid('on')}
        steps={STEP_COUNT}
        loop={loop}
        onLoopChange={(next) => write({ start: next.start + 1, length: next.length }, false)}
        onLoopCommit={(next) => write({ start: next.start + 1, length: next.length }, true)}
        on={Array.from({ length: STEP_COUNT }, (_, i) => stepValue(values, 'on', i) > 0)}
        onOnChange={(i, on) => write({ [patternKey('on', i)]: on ? 1 : 0 }, true)}
        onRandomizeOn={() => write(Object.fromEntries(Array.from({ length: STEP_COUNT }, (_, i) => [patternKey('on', i), Math.random() < 0.5 ? 1 : 0])), true)}
        playing={running && ev.plays ? ev.stored.pitch : null}
        lanes={lanes}
        device={touch ? 'phone' : 'desktop'}
        footer={footer}
      />
    </div>
  );
}

/**
 * The generator's own screen (Ephemeris: the Orbit) at `size` px, with the same feeds as everywhere, so
 * it plays what the unit plays; a tap on a day writes as the lanes do. The play monitor draws it large.
 */
export function GeneratorScreen({ generator, size, width = size }: { generator: Generator; size: number; width?: number }) {
  const transport = useEngineTransport();
  const playing = React.useSyncExternalStore(transport.subscribe, transport.isPlaying);
  const write = useSlotWrite(generator);
  const definition = MODULE_CATALOG.get(generator.slot.moduleId);
  const feeds = useScreenFeeds(definition, generator.dimensionId, generator.slot, playing, null);
  const bypassed = slotIsOff(generator.slot);
  const screen = React.useMemo(() => {
    if (!definition) return null;
    const options = {
      ...screenOptions(definition, feeds, bypassed, playing),
      onParamCommit: (key: string, value: number | string) => write({ [key]: value }, true),
      onParamsCommit: (changes: Readonly<Record<string, number | string>>) => write({ ...changes }, true),
    };
    const { side: _side, sideRatio: _ratio, plotHeight: _height, ...built } = moduleScreenProps(definition, generator.slot.params ?? {}, options) ?? {};
    return built;
  }, [definition, feeds, bypassed, playing, generator.slot.params, write]);
  if (!screen) return null;
  return (
    <div data-ui-interactive style={{ width }}>
      <ModuleScreen {...screen} plotHeight={size} bare textless />
    </div>
  );
}
