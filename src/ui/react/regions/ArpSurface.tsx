/**
 * @file src/ui/react/regions/ArpSurface.tsx
 * @description The instrument's surface while an arpeggiator leads the chain: its grid (only while
 * the Grid is on: the design library's StepLanes, a Length from step 1, On, Loudness, Length and a
 * Chord row), the keys to play it from (KeysSurface, with the notes Hold keeps dashed and the ones it
 * plays now filled), Hold and Grid as the panel's pads beside them, and one row of its playing
 * controls: the Order, the Rate, then Gate, Swing, Distance (st · deg · inv) and Steps.
 *
 * It edits the slot's values like Ephemeris' surface (the stage's `setSlotParams` in the Studio, the
 * running voice in play). What lights up is what the unit plays: the step comes from the voice's
 * beat through the module's own arithmetic (arp.ts), with the held notes the unit has.
 */
import * as React from 'react';
import { Param } from 'plantasia.space-design/react/arrow';
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from 'plantasia.space-design/react';
import { ModuleKnob, ModulePad, StepLanes, type ModulePanelControl, type ModulePanelModes, type StepLane } from 'plantasia.space-design/react/module-components';
import { Icon } from 'plantasia.space-design/icons';
import { Columns4, Pin } from 'lucide-react';

import { useEngineModules, useEngineVoiceId } from '../engine/EngineContext';
import { useTransport } from '../engine/useSpectrum';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { notesRoomSeed } from '../../../audio/notes/notesRoom';
import { findParam, listParams, type ModuleManifest } from '../../../audio/modules/schema';
import {
  GRID_STEPS, ORDERS, ORDER_LABELS, arpEvent, gridKey, gridLength, gridStep, stepNow, type ArpOrder,
} from '../../../audio/modules/midi-effects/arpeggiator/v1/arp';
import { RateMenu } from './RateClock';
import { useClockSources } from './clockSources';
import { readGeneratorTime, useDeckTonality } from './screenFeeds';
import { useGenerator, useSlotWrite, type Generator } from './generatorSlot';
import { KeysSurface } from './KeysSurface';
import { useStageSize } from './stageSize';

type Values = Record<string, number | string>;

const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))}`;
const pct = (v: number) => `${Math.round(v)} %`;
/** The surface's columns, px: the row labels on the left and the side (tools, Hold and Grid) on the right. The steps and the keys share the middle. */
const LABELS_WIDTH = 84;
const SIDE_WIDTH = 72;
/**
 * On a phone the grid and the keys share the screen with the controls: the lanes' bars and the keys
 * are lower than on their own (StepLanes 150 px, Keys 158 px), so the bar below stays in view.
 */
const PHONE_LANE_HEIGHT = 72;
const PHONE_KEYS_HEIGHT = 116;
/** A lane's − / + move every step by this much. */
const NUDGE = 10;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** An order: its glyph from the shared icon set (resolved live, so a newly published one shows at once), then its name. */
function OrderFace({ order }: { order: ArpOrder }) {
  return (
    <>
      <Icon name={`module-ord-${order.toLowerCase()}`} style={{ width: 20, height: 14, flex: 'none' }} />
      <span style={{ fontSize: 11 }}>{ORDER_LABELS[order]}</span>
    </>
  );
}

type GridProps = Omit<React.ComponentProps<typeof StepLanes>, 'playing'>;
type Write = (changes: Values, commit: boolean) => void;

/** The grid's StepLanes, everything but the step playing: rebuilt only when a value changes. */
function gridProps(values: Values, write: Write, set: (key: string, value: number | string) => void, touch: boolean, manifest: ModuleManifest | undefined): GridProps {
  const steps = Array.from({ length: GRID_STEPS }, (_, i) => gridStep(values, i));
  const lane = (field: 'lvl' | 'len', label: string): StepLane => {
    const shown = steps.map((step) => step[field]);
    const draw = (drawn: number[], commit: boolean) => {
      const changes: Values = {};
      drawn.forEach((v, i) => { if (v !== shown[i]) changes[gridKey(field, i)] = Math.round(v); });
      // On release with nothing new, a step written back as it is closes the gesture.
      if (commit && !Object.keys(changes).length) changes[gridKey(field, 0)] = shown[0];
      write(changes, commit);
    };
    return {
      id: field, label, hint: findParam(manifest, gridKey(field, 0))?.description, values: shown, min: 0, max: 100, step: 1, format: pct, length: null, playhead: null,
      onValueChange: (drawn) => draw(drawn, false),
      onValueCommit: (drawn) => draw(drawn, true),
      onShift: (direction) => write(Object.fromEntries(shown.map((v, i) => [gridKey(field, i), clamp(v + direction * NUDGE, 0, 100)])), true),
      onRandomize: () => write(Object.fromEntries(shown.map((_, i) => [gridKey(field, i), Math.round(Math.random() * 100)])), true),
    };
  };
  /** New on / off cells for a row, at random (an edit of the pattern, saved like any other: not a room draw). */
  const randomCells = (field: 'on' | 'chord', share: number) =>
    write(Object.fromEntries(steps.map((_, i) => [gridKey(field, i), Math.random() < share ? 1 : 0])), true);
  return {
    steps: GRID_STEPS,
    loop: { start: 0, length: gridLength(values) },
    anchored: true,
    lengths: false,
    loopLabel: 'Length',
    onLoopChange: (next) => write({ gridLength: next.length }, false),
    onLoopCommit: (next) => write({ gridLength: next.length }, true),
    on: steps.map((step) => step.on),
    onOnChange: (i, on) => set(gridKey('on', i), on ? 1 : 0),
    onRandomizeOn: () => randomCells('on', 0.7),
    sideWidth: touch ? undefined : SIDE_WIDTH,
    laneHeight: touch ? PHONE_LANE_HEIGHT : undefined,
    lanes: [lane('lvl', touch ? 'Loud' : 'Loudness'), lane('len', 'Length')],
    toggles: [{
      id: 'chord', label: 'Chord', values: steps.map((step) => step.chord),
      describe: (i, on) => `Step ${i + 1} ${on ? 'plays every note · tap for one' : 'plays one note · tap for all'}`,
      face: <Columns4 size={12} aria-hidden />,
      onChange: (i, on) => set(gridKey('chord', i), on ? 1 : 0),
      onRandomize: () => randomCells('chord', 0.25),
    }],
    device: touch ? 'phone' : 'desktop',
  };
}

const keysOf = (list: string) => (list ? list.split(',').map(Number) : []);

/**
 * What moves while it plays: the grid's step, the notes it strikes, the keys Hold keeps, the hint.
 * Only this part reads the transport (every tick), so the controls never re-render with it, and
 * the grid and the keys redraw only when their step or their notes change.
 */
function ArpPlayArea({ generator, values, grid, pads, touch }: {
  generator: Generator; values: Values; grid: GridProps | null; pads: React.ReactNode; touch: boolean;
}) {
  const modules = useEngineModules();
  const tonality = useDeckTonality(true);
  const { dimensionId } = generator;
  const voice = useEngineVoiceId();
  const generatorSlotId = generator.slot.slotId;
  const readTime = React.useCallback(() => readGeneratorTime(modules, dimensionId, voice, generatorSlotId), [modules, dimensionId, voice, generatorSlotId]);
  const reading = useTransport(readTime);
  const held = reading?.held ?? [];
  const running = !!reading?.running;
  const slot = Math.max(0, (modules.getChains()[dimensionId] ?? []).findIndex((x) => x.slotId === generator.slot.slotId));
  const { s } = stepNow(reading, values.rate);
  const ev = arpEvent(values, s, {
    held: held.map((note, lane) => ({ lane, key: note.key, vel: note.vel })), tonality, room: notesRoomSeed(), slot, bar: reading?.bar,
  });
  const sounding = running && !ev.rest;
  const g = sounding && grid ? ev.g : null;
  // As strings, so a tick that strikes the same notes keeps the same marks and the keys don't redraw.
  const playing = sounding ? ev.notes.map((n) => n.key).join(',') : '';
  // Held from any source; a key Hold keeps reads as latched (dashed), never as held.
  const heldKeys = held.filter((n) => !n.latched).map((n) => n.key).join(',');
  const latched = held.filter((n) => n.latched).map((n) => n.key).join(',');
  const marks = React.useMemo(() => ({ held: keysOf(heldKeys), latched: keysOf(latched), playing: keysOf(playing) }), [heldKeys, latched, playing]);
  const keys = React.useMemo(() => <KeysSurface fill marks={marks} mobileHeight={PHONE_KEYS_HEIGHT} />, [marks]);
  const gridView = React.useMemo(
    () => (grid ? <StepLanes {...grid} playing={g} lanes={grid.lanes.map((lane) => ({ ...lane, playhead: g }))} /> : null),
    [grid, g],
  );
  const hint = !held.length ? (touch ? 'Press and hold keys to play them' : 'Press and hold some keys: they play one after another') : !running ? 'Press Play to start' : '';
  return (
    <>
      {gridView}
      <div className="orbiters-react-ui__arp-keys">
        <span className="orbiters-react-ui__arp-label">Keys</span>
        <div className="orbiters-react-ui__arp-keys-bed">
          {keys}
          {hint && <span className="orbiters-react-ui__arp-hint">{hint}</span>}
        </div>
        {pads}
      </div>
    </>
  );
}

export function ArpSurface({ slotId }: { slotId?: string | null } = {}) {
  const generator = useGenerator(slotId);
  // Its desktop layout needs a wide stage; below that, the touch layout.
  const touch = useStageSize().w !== 'wide';
  const write = useSlotWrite(generator);
  // The other dimensions Rate can step on.
  const sources = useClockSources(generator?.dimensionId ?? null);

  const definition = generator ? MODULE_CATALOG.get(generator.slot.moduleId) : undefined;
  const values = React.useMemo<Values>(() => ({
    ...Object.fromEntries(definition ? listParams(definition.manifest).map(({ param }) => [param.key, param.default]) : []),
    ...(generator?.slot.params as Values | undefined),
  }), [definition, generator?.slot.params]);
  const set = React.useCallback((key: string, value: number | string) => write({ [key]: value }, true), [write]);
  const grid = React.useMemo(() => (values.grid === 'on' ? gridProps(values, write, set, touch, definition?.manifest) : null), [values, write, set, touch, definition]);

  // ── Hold and Grid: the panel's pads, beside the keys ──────────────────────
  const hold = String(values.hold);
  const gridOn = String(values.grid);
  const pads = React.useMemo(() => {
    const pad = (key: 'hold' | 'grid', value: string, text: string, icon: React.ReactNode, offNote: string, onNote: string): ModulePanelModes => ({
      id: key, label: text, value, toggle: true, enable: true, big: true,
      options: [{ value: 'off', label: `${text} · off: ${offNote}`, text, icon }, { value: 'on', label: `${text} · on: ${onNote}`, text, icon }],
      onValueChange: (next) => set(key, next),
    });
    return (
      <span className="orbiters-react-ui__arp-pads">
        <ModulePad modes={pad('hold', hold, 'Hold', <Pin size={16} strokeWidth={1.5} aria-hidden />, 'the notes play only while you press them', 'the notes keep playing after you let go')} className="orbiters-react-ui__arp-pad" />
        <ModulePad modes={pad('grid', gridOn, 'Grid', <Columns4 size={16} strokeWidth={1.5} aria-hidden />, 'every step plays', 'your rhythm')} className="orbiters-react-ui__arp-pad" />
      </span>
    );
  }, [hold, gridOn, set]);

  if (!generator) return null;
  const num = (key: string) => Number(values[key]);
  // What a control does, for the control tooltips: its parameter's description.
  const hint = (key: string) => findParam(definition?.manifest, key)?.description;

  // ── The controls row ──────────────────────────────────────────────────────
  const order = (ORDERS as readonly string[]).includes(String(values.order)) ? values.order as ArpOrder : 'up';
  const orderPicker = touch ? (
    <span className="orbiters-react-ui__arp-cell">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-label={`Order · ${ORDER_LABELS[order]}`} data-hint={hint('order')}><OrderFace order={order} /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top">
          <DropdownMenuRadioGroup value={order} onValueChange={(next) => set('order', next)}>
            {ORDERS.map((o) => <DropdownMenuRadioItem key={o} value={o}><OrderFace order={o} /></DropdownMenuRadioItem>)}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <span>Order</span>
    </span>
  ) : (
    <span className="orbiters-react-ui__arp-cell">
      <span className="orbiters-react-ui__arp-orders" role="radiogroup" aria-label="Order">
        {ORDERS.map((o) => (
          <Button key={o} size="sm" variant={o === order ? 'default' : 'ghost'} role="radio" aria-checked={o === order} aria-label={ORDER_LABELS[o]} data-hint={[ORDER_LABELS[o], hint('order')].filter(Boolean).join(' · ')}
            onClick={() => set('order', o)}><OrderFace order={o} /></Button>
        ))}
      </span>
    </span>
  );
  // Rate: the shared list (note values, then the dimensions it can step on), as on the Step Sequencer.
  const rate = (
    <span className="orbiters-react-ui__arp-cell">
      <RateMenu rate={num('rate')} clock={values.clock} sources={sources} onPick={(changes) => write(changes, true)} hint={hint('rate')} hits="each hit plays its next note" />
      <span>Rate</span>
    </span>
  );
  const knob = (key: string, label: string, min: number, max: number, format: (v: number) => string, extra: Partial<ModulePanelControl> = {}) => {
    const control: ModulePanelControl = {
      id: key, label, hint: hint(key), value: num(key), min, max, step: 1, precision: 0, format,
      onValueChange: (v) => write({ [key]: Math.round(v) }, false), onValueCommit: (v) => write({ [key]: Math.round(v) }, true), ...extra,
    };
    return (
      <span key={key} className="orbiters-react-ui__arp-knob" data-na={extra.na || undefined}>
        <ModuleKnob control={control} readOnly={!!extra.na} />
        <span className="orbiters-react-ui__arp-cell" data-align="start">
          {extra.na ? <span className="orbiters-react-ui__arp-na">n/a</span> : (
            <Param variant="ghost" aria-label={label} data-hint={control.hint} value={control.value} min={min} max={max} step={1} precision={0} format={format} commitIfUnchanged
              onValueChange={control.onValueChange} onValueCommit={control.onValueCommit} />
          )}
          <span>{label}</span>
        </span>
      </span>
    );
  };
  const mode = String(values.shiftMode ?? 'semitones');
  const degrees = mode === 'degrees';
  const gate = num('gate');
  const shiftBy = (
    <span className="orbiters-react-ui__arp-shift" role="radiogroup" aria-label="Shift by">
      {(['semitones', 'degrees', 'inversions'] as const).map((m) => (
        <Button key={m} size="sm" variant={m === mode ? 'default' : 'ghost'} role="radio" aria-checked={m === mode} data-hint={[`${m[0].toUpperCase()}${m.slice(1)}`, hint('shiftMode')].filter(Boolean).join(' · ')} onClick={() => set('shiftMode', m)}>
          {m === 'semitones' ? 'st' : m === 'degrees' ? 'deg' : 'inv'}
        </Button>
      ))}
    </span>
  );

  return (
    <div className="orbiters-react-ui__arp-surface"
      style={{ '--arp-labels': `${LABELS_WIDTH}px`, '--arp-side': `${SIDE_WIDTH}px` } as React.CSSProperties}>
      <ArpPlayArea generator={generator} values={values} grid={grid} pads={pads} touch={touch} />
      <div className="orbiters-react-ui__arp-bar">
        {/* On a phone the Order is a menu: it joins the row, so the bar is one row. */}
        {!touch && orderPicker}
        <span className="orbiters-react-ui__arp-params">
          {touch && orderPicker}
          {rate}
          {knob('gate', gate > 100 ? 'Legato' : 'Gate', 1, 150, pct, { marks: [100] })}
          {knob('swing', 'Swing', 0, 100, pct)}
          <span className="orbiters-react-ui__arp-knob">
            {shiftBy}
            {knob(degrees ? 'distanceDeg' : 'distance', 'Distance', degrees ? -14 : -24, degrees ? 14 : 24,
              (v) => `${signed(v)} ${degrees ? 'deg' : 'st'}`, { kind: 'stepped', origin: 'center', na: mode === 'inversions', naNote: 'not used with inversions' })}
          </span>
          {knob('steps', 'Steps', 0, 8, (v) => String(Math.round(v)), { kind: 'stepped' })}
        </span>
      </div>
    </div>
  );
}
