/**
 * Play's monitor for the pinned modules, on a device's screen: the same plan play draws
 * (`layoutMonitor`, its limits), so every combination of screen formats and range lines can be seen
 * before a format changes. The pinned modules take the grid's places in pin order, row by row (1 2 3,
 * then 4 5 6), as play shows the Panels that are on; each is its screen or its range lines. On a narrow
 * device, the first column, where play's carousel opens. Screens are drawn at rest (default values,
 * nothing playing): this view is for their sizes, the drawer cards are for their motion.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DrumSequencerScreen, ModuleRangeLine, ModuleScreen, type ModuleScreenProps } from 'plantasia.space-design/react/module-components';
import { AXIS_KEYS, MAX_PANELS_ON } from '../../rack';
import { isDrumsPlayerDefinition, listParams, type ModuleDefinition } from '../../audio/modules/schema';
import { useSourceDrumsEditor, type DrumsSource } from '../../ui/react/regions/DrumsSurface';
import { DEFAULT_TONALITY } from '../../sync/tonality';
import { moduleScreenProps } from '../../audio/modules/panel';
import { layoutMonitor, MONITOR_LIMITS, type MonitorRoom } from '../../ui/react/regions/monitorLayout';
import type { HarnessModule } from './groups';

/** The devices, CSS px (portrait, as held). */
export const DEVICES = { phone: [390, 844], landscape: [844, 390], tablet: [820, 1180], desktop: [1440, 900] } as const;
export type Device = keyof typeof DEVICES;

/** The box every screen takes: play's range today, or one ratio (width over height) to try. */
export const BOXES = { play: null, '2:1': 2, '1.2:1': 1.2, '1:1': 1 } as const;
export type Box = keyof typeof BOXES;

/**
 * The room play measures, for a stage `w` × `h`: the knobs' row spans the stage less about 4 % a side
 * (measured in play), its foot is the stage's; the header above takes about 56 px.
 */
function roomFor(w: number, h: number): MonitorRoom & { rowHeight: number } {
  const rowHeight = Math.max(96, Math.round(h * 0.12));
  return { rowWidth: Math.round(w * 0.92), stageHeight: h, reach: h - rowHeight - 56, rowHeight };
}

/** Two range lines a module would show: its first two parameters, at their defaults. */
function linesOf(definition: ModuleDefinition) {
  return listParams(definition.manifest).flatMap(({ param }) => {
    if (!('min' in param) || typeof param.min !== 'number' || typeof param.max !== 'number') return [];
    const value = Number(param.default ?? param.min);
    const position = param.max === param.min ? 0 : (value - param.min) / (param.max - param.min);
    return [{ id: param.key, label: `${definition.manifest.type} · ${param.caption}`, value: `${value}${'unit' in param && param.unit ? ` ${param.unit}` : ''}`, position, rest: position }];
  }).slice(0, 2);
}

/** One place on the monitor: a module, as its screen or as its range lines. */
export interface MonitorSlot { module: HarnessModule; asLines: boolean }

/** Five formats, one module each, for the combinations: every pairing, top and bottom, in a column. */
export const FORMAT_SAMPLES = [
  { label: 'square', short: 'analog', asLines: false },
  { label: '1.2:1', short: 'delay', asLines: false },
  { label: '2:1', short: 'oneEcho', asLines: false },
  { label: '3:1', short: 'parametricEq', asLines: false },
  { label: 'lines', short: 'velocity', asLines: true },
] as const;

/** The generators play draws as their own picture in their place. */
export const GENERATOR_SAMPLES = ['stepSequencer', 'arpeggiator', 'drumSequencer'] as const;

export function PlayMonitor({ slots, device, box, title, onToggle }: {
  /** In order onto the grid's places, row by row: the first six. */
  slots: readonly MonitorSlot[];
  device: Device;
  box: Box;
  title?: string;
  /** Switches a slot between its screen and its lines; absent, the slots are fixed. */
  onToggle?: (at: number) => void;
}) {
  const [w, h] = DEVICES[device];
  const room = roomFor(w, h);
  const placed = useMemo(() => {
    // Only the first generator draws its own picture, as play's head of the chain does; another shows its screen or lines.
    const head = slots.slice(0, MAX_PANELS_ON).findIndex((slot) => !slot.asLines && slot.module.definition.kind === 'generator');
    return slots.slice(0, MAX_PANELS_ON).map((slot, at) => {
      const { definition } = slot.module;
      const generator = at === head;
      const asLines = slot.asLines || !(definition.screen || generator);
      return { ...slot, at, key: `${slot.module.id}#${at}`, asLines, generator, lines: linesOf(definition) };
    });
  }, [slots]);
  const ratio = BOXES[box];
  const limits = ratio ? { ...MONITOR_LIMITS, minAspect: ratio, maxAspect: ratio } : MONITOR_LIMITS;
  const layout = layoutMonitor(placed.map((slot) => ({ id: slot.key, picture: !slot.asLines, lines: slot.lines.length })), room, limits);
  const { gap, lineHeight } = MONITOR_LIMITS;
  const { width, height } = layout.cell;
  const rows = Math.max(0, ...layout.places.map((place) => place.row + 1));
  const outline = '1px dashed color-mix(in oklab, var(--foreground) 12%, transparent)';
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: 12 }}>
      {title ? <strong>{title}</strong> : null}
      {placed.map(({ module, at, key, asLines }) => <button key={key} type="button" disabled={!onToggle} onClick={() => onToggle?.(at)}
        style={{ font: 'inherit', padding: '2px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'transparent', color: 'var(--foreground)', cursor: onToggle ? 'pointer' : 'default' }}>
        {at + 1} · {module.name} ({asLines ? 'lines' : 'screen'})
      </button>)}
      <span style={{ opacity: 0.6 }}>
        {w} × {h} · cell {width} × {height}{height ? ` (${(width / height).toFixed(2)}:1)` : ''}{layout.pair ? ' · pair' : ''}{layout.compact ? ' · small' : ''}{layout.single ? ` · one column of ${layout.pages}` : ''}
      </span>
    </div>
    {/* The device's stage: the monitor hangs from under the header, the knobs' row stands at the foot. */}
    <div className="dark" style={{ position: 'relative', width: w, height: h, flex: 'none', overflow: 'hidden', border: '1px solid var(--border)', borderRadius: 12, background: '#000', color: 'var(--foreground)' }}>
      <div style={{ height: 56, borderBottom: '1px dashed color-mix(in oklab, var(--foreground) 15%, transparent)', fontSize: 11, opacity: 0.4, padding: 8, boxSizing: 'border-box' }}>header</div>
      <div style={{ position: 'absolute', left: (w - room.rowWidth) / 2, width: room.rowWidth, top: 56, height: room.reach, display: 'flex', alignItems: 'flex-start', paddingTop: gap, boxSizing: 'border-box' }}>
        {(layout.single ? [0] : layout.columns).map((column) => <div key={column} style={{ display: 'flex', flex: '1 1 0', justifyContent: 'center', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap, width: layout.columnWidth, maxWidth: '100%' }}>
            {[...Array(rows).keys()].map((row) => {
              const place = layout.places.find((p) => p.column === column && p.row === row);
              const entry = place && placed[place.index];
              if (!place || !entry) return <div key={`empty-${row}`} style={{ width, height, flex: 'none' }} />;
              const { definition } = entry.module;
              if (place.picture && entry.generator) return <GeneratorTile key={entry.key} definition={definition} width={width} height={height} />;
              if (place.picture) return <FittedScreen key={entry.key} definition={definition} width={width} height={height} compact={layout.compact} pair={layout.pair} />;
              // Lines in a cell: a box a screen's size, as play draws it.
              return <div key={entry.key} style={{ width, height, maxWidth: '100%', flex: 'none', display: 'flex', flexDirection: 'column', gap, overflow: 'hidden', outline }}>
                {entry.lines.slice(0, place.lines).map((line) => <div key={line.id} style={{ width: '100%', height: lineHeight, overflow: 'hidden', flex: 'none' }}>
                  <ModuleRangeLine label={line.label} value={line.value} position={line.position} rest={line.rest} size={layout.single ? 's' : 'm'} />
                </div>)}
              </div>;
            })}
          </div>
        </div>)}
      </div>
      <div style={{ position: 'absolute', left: (w - room.rowWidth) / 2, width: room.rowWidth, bottom: 0, height: room.rowHeight, display: 'flex', borderTop: '1px dashed color-mix(in oklab, var(--foreground) 15%, transparent)' }}>
        {AXIS_KEYS.map((axis) => <div key={axis} style={{ flex: '1 1 0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, opacity: 0.5 }}>{axis.toUpperCase()} knob</div>)}
      </div>
    </div>
  </div>;
}

/**
 * Values to draw the monitor's screens with instead of the defaults, from the URL:
 * `set=delay.mix:60,delay.pingPong:on` (a module's short id, a parameter, a value). Read once.
 */
const SET: Readonly<Record<string, Record<string, number | string>>> = (() => {
  const out: Record<string, Record<string, number | string>> = {};
  for (const entry of (new URLSearchParams(window.location.search).get('set') ?? '').split(',').filter(Boolean)) {
    const [path, value = ''] = entry.split(':');
    const [short, key] = path.split('.');
    if (!short || !key) continue;
    (out[short] ??= {})[key] = value !== '' && Number.isFinite(Number(value)) ? Number(value) : value;
  }
  return out;
})();
export const valuesOf = (definition: ModuleDefinition) => SET[definition.manifest.id.replace(/^ps\./, '')] ?? {};

/** A screen in its box, as play fits it: the plot gives way to the words above and below it; too little room, the plot alone. */
function FittedScreen({ definition, width, height, compact, pair }: { definition: ModuleDefinition; width: number; height: number; compact: boolean; pair: boolean }) {
  const inner = useRef<HTMLDivElement | null>(null);
  const [words, setWords] = useState(40);
  const textless = height - words < MONITOR_LIMITS.plotWithWords;
  const plot = textless ? height : height - words;
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el || textless) return;
    const next = Math.round(el.getBoundingClientRect().height - plot);
    if (next > 0 && Math.abs(next - words) > 1) setWords(next);
  }, [plot, words, textless, definition]);
  const built = useMemo(() => {
    const { side, sideRatio, plotHeight: _height, ...main } = moduleScreenProps(definition, valuesOf(definition), { playing: false }) ?? {};
    return { main: { ...main, label: main.label ?? definition.manifest.type } as ModuleScreenProps, side: side as ModuleScreenProps | undefined, ratio: sideRatio ?? 0.36 };
  }, [definition]);
  const shared = { size: compact ? 's' : 'm', plotHeight: plot, bare: true, readOnly: true, textless: textless || definition.kind === 'generator' } as const;
  return <div style={{ width, height, flex: 'none', maxWidth: '100%', overflow: 'hidden', outline: '1px dashed color-mix(in oklab, var(--foreground) 12%, transparent)' }}>
    <div ref={inner} style={{ display: 'flex', alignItems: 'flex-start', gap: 2 }}>
      <ModuleScreen {...built.main} {...shared} style={{ flex: '1 1 0', minWidth: 0 }} />
      {pair && built.side ? <ModuleScreen {...built.side} {...shared} data-side style={{ flex: 'none', width: `${built.ratio * 100}%` }} /> : null}
    </div>
  </div>;
}

const NO_WRITE = () => {};
/** One object for every read: the editor reads it through useSyncExternalStore. */
const NO_CHAINS = Object.freeze({});

/** Nothing changes at rest: a source with no beat, no readings and a launch grid of one bar. */
const STILL_DRUMS: DrumsSource = {
  voiceId: 'harness',
  modules: { subscribe: () => () => {}, getChains: () => NO_CHAINS, musicalTime: () => null, drumsReading: () => null },
  deck: { read: () => ({ tonality: DEFAULT_TONALITY, launchGridBars: 1 }), subscribe: () => () => {}, setLaunchGridBars: () => {} },
  note: () => {},
};

/**
 * A generator in its box as play draws it (CrossMonitor's GeneratorTile): its square picture in the
 * middle at the box's height, as wide as the screen's own narrowest at least (GeneratorScreen), or a Drum
 * Sequencer's screen filling it. At rest.
 */
function GeneratorTile({ definition, width, height }: { definition: ModuleDefinition; width: number; height: number }) {
  return <div data-generator="" style={{ width, height, flex: 'none', maxWidth: '100%', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', outline: '1px dashed color-mix(in oklab, var(--foreground) 12%, transparent)' }}>
    {/* The Drum Sequencer's screen fills the whole box, as play's `.orbiters-react-ui__monitor-fill` gives it (the harness loads only the lib's styles). */}
    {isDrumsPlayerDefinition(definition) ? <div style={{ display: 'flex', flex: '1 1 0', alignSelf: 'stretch', minWidth: 0 }}><StillDrums definition={definition} /></div> : <SquareScreen definition={definition} size={height} width={width} />}
  </div>;
}

function StillDrums({ definition }: { definition: ModuleDefinition }) {
  const drums = useSourceDrumsEditor(STILL_DRUMS, { slotId: 'harness', moduleId: definition.manifest.id, params: undefined, pattern: undefined, writeValues: NO_WRITE, writePattern: NO_WRITE });
  return <DrumSequencerScreen {...drums} bare />;
}

function SquareScreen({ definition, size, width }: { definition: ModuleDefinition; size: number; width: number }) {
  const built = useMemo(() => {
    const { side: _side, sideRatio: _ratio, plotHeight: _height, ...main } = moduleScreenProps(definition, valuesOf(definition), { playing: false }) ?? {};
    return main as ModuleScreenProps;
  }, [definition]);
  return <div style={{ width }}><ModuleScreen {...built} plotHeight={size} bare textless /></div>;
}
