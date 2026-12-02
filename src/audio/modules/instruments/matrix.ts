import type { ModuleGroup, ModuleStripPage, ModuleTable, ParamValues } from '../schema';

// The modulation matrix every notes instrument shares (the instruments standard §3.3): two tables in
// one folding Matrix group, a tab each. Modulation: the instrument's own envelopes and LFOs across.
// MIDI: what the player sends across, the same six in every instrument. Targets down, an amount in
// each cell. A cell is an ordinary parameter, `m_<source>_<target>`, −100 … 100 % of its target's
// full scale, 0 when nothing is routed.

/** A column: what it reads, and whether one value serves the whole instrument (`wide`) or each note has its own. */
export interface MatrixSource {
  value: string;
  name: string;
  short: string;
  reads: string;
  wide: boolean;
  /** An icon in the shared icon set, the same one the source's own tab shows. */
  icon?: string;
  /** An LFO source: the prefix of the connection (`lfoConnection`) it reads, so the panel can name the bank LFO in it. */
  lfo?: string;
}

/** The MIDI tab's columns, in the .dsp's order. */
export const MIDI_SOURCES = Object.freeze([
  { value: 'velocity', name: 'Velocity', short: 'Vel', reads: 'the note\'s velocity, 0 … 1', wide: false, icon: 'module-velocity' },
  { value: 'key', name: 'Key', short: 'Key', reads: 'the key around C3, −1 … 1', wide: false, icon: 'module-keys' },
  { value: 'bend', name: 'Pitch bend', short: 'PB', reads: 'the pitch bend wheel, −1 … 1', wide: true, icon: 'module-bend' },
  { value: 'pressure', name: 'Pressure', short: 'Press', reads: 'the keyboard\'s pressure, 0 … 1', wide: true, icon: 'module-pressure' },
  { value: 'wheel', name: 'Mod wheel', short: 'Mod', reads: 'the mod wheel, 0 … 1', wide: true, icon: 'module-wheel' },
  { value: 'random', name: 'Random', short: 'Rand', reads: 'a value drawn for each note, −1 … 1', wide: false, icon: 'module-random' },
] as const satisfies readonly MatrixSource[]);

/**
 * A Modulation tab's column for an LFO slot (`LFO`, or `LFO 1` / `LFO 2` where the instrument has two),
 * reading the connection `lfo` (its prefix). The slot keeps its name; the panel adds the bank LFO in it.
 */
export const lfoSource = (value: string, name: string, lfo: string): MatrixSource => ({ value, name, short: name, reads: `${name}, −1 … 1`, wide: true, icon: 'sine', lfo });

/** What ±100 % of a cell adds, by the kind of target: a number means the same in every instrument. */
export const MATRIX_SCALES = Object.freeze({
  pitch: { text: '±12 st', amount: 12, step: 0.1, precision: 1 },
  cutoff: { text: '±5 oct', amount: 5, step: 1, precision: 0 },
  percent: { text: '±100 %', amount: 100, step: 1, precision: 0 },
  vibrato: { text: '±1 st of vibrato', amount: 1, step: 1, precision: 0 },
} as const);

/** A row: what it moves, its full scale, and the control whose value it adds to (`of`). */
export interface MatrixTarget {
  value: string;
  name: string;
  short: string;
  scale: keyof typeof MATRIX_SCALES;
  /** What the amounts move, said plainly for a cell's description ("the cutoff"). */
  moves: string;
  /** The row's own control: its value fills the label, and touching it brings the row in. */
  of?: string;
  /** The row shows from the start. */
  always?: true;
  /** One value for the whole instrument (an LFO's amount): only the instrument-wide sources reach it. */
  wide?: true;
  /** Cells that rest off 0, by source (the wheel's vibrato at 50 %): what the instrument does before anyone sets it. */
  rest?: Readonly<Record<string, number>>;
}

/**
 * The pitch bend's reach before anyone sets it: 2 semitones of the Pitch row's 12 (100 / 6 %), written
 * to the four decimals a .dsp control's default keeps: a thousandth of a cent from exact.
 */
export const BEND_PITCH_DEFAULT = 16.6667;

/** A cell's parameter: `m_<source>_<target>`. */
export const cellKey = (source: string, target: string) => `m_${source}_${target}`;

/** Whether a cell exists: an instrument-wide target takes instrument-wide sources only. */
export const cellExists = (source: MatrixSource, target: MatrixTarget) => !target.wide || source.wide;

/** A cell as a parameter of the Matrix group. */
export const cellParam = (source: MatrixSource, target: MatrixTarget) => {
  const scale = MATRIX_SCALES[target.scale];
  const rest = target.rest?.[source.value] ?? (source.value === 'bend' && target.value === 'pitch' ? BEND_PITCH_DEFAULT : 0);
  return {
    key: cellKey(source.value, target.value), caption: source.name, unit: '%', type: 'float', min: -100, max: 100, default: rest,
    step: scale.step, precision: scale.precision, curve: 'lin', display: 'signed', reactivity: 'live', control: 'amount',
    mapping: { min: Math.max(-100, rest - 40), equilibrium: rest, max: Math.min(100, rest + 60) },
    description: `${source.name} › ${target.name}: how far ${source.reads} moves ${target.moves}. ±100 % is ${scale.text}. 0: no route.`,
  } as const;
};

/** Six 40 px cells and the gaps between them: every tab is this wide, fewer columns get wider cells. */
const CELL = 40;
const CELL_GAP = 2;
const LABEL = 56;
const SCROLL_BAR = 12;
const CELLS_WIDTH = MIDI_SOURCES.length * (CELL + CELL_GAP);

const tableOf = (sources: readonly MatrixSource[], targets: readonly MatrixTarget[]): ModuleTable => ({
  columns: sources.map((source) => ({
    caption: source.short, width: Math.floor(CELLS_WIDTH / sources.length) - CELL_GAP, ...(source.icon ? { icon: source.icon } : {}), ...(source.lfo ? { lfo: source.lfo } : {}),
  })),
  rows: targets.map((target) => ({
    label: target.short,
    cells: sources.map((source) => (cellExists(source, target) ? cellKey(source.value, target.value) : null)),
    ...(target.of ? { of: target.of } : {}),
    ...(target.always ? { always: true as const } : {}),
  })),
  labelWidth: LABEL,
  rowHeight: 26,
  // The rows share the height the drawer leaves, closer as rows are added.
  rowGap: [2, 12],
  cellGap: CELL_GAP,
  scroll: true,
  inUse: true,
});

/**
 * The Matrix group: Modulation first (left out by an instrument with no modulator of its own), then
 * MIDI. `modulation.targets` and `midi` list each tab's rows; a target in both is one row a tab.
 */
export function matrixGroup({ modulation, midi }: {
  modulation?: { sources: readonly MatrixSource[]; targets: readonly MatrixTarget[] };
  midi: readonly MatrixTarget[];
}): ModuleGroup {
  const tabs = [
    ...(modulation ? [{ title: 'Modulation', icon: 'sine', sources: modulation.sources, targets: modulation.targets }] : []),
    { title: 'MIDI', icon: 'midi', sources: MIDI_SOURCES as readonly MatrixSource[], targets: midi },
  ];
  return {
    id: 'matrix',
    caption: 'Matrix',
    fold: true,
    strip: {
      tabs: true,
      pages: tabs.map((tab): ModuleStripPage => ({ title: tab.title, icon: tab.icon, params: [], table: tableOf(tab.sources, tab.targets) })),
    },
    // The labels, the cells, the tile's padding, and room for a scroll bar beside the rows.
    width: LABEL + CELLS_WIDTH + 22 + SCROLL_BAR,
    params: tabs.flatMap((tab) => tab.targets.flatMap((target) => tab.sources.filter((source) => cellExists(source, target)).map((source) => cellParam(source, target)))),
  };
}

/** Every cell key of a Matrix group, for the manifest's .dsp controls. */
export const matrixKeys = (group: ModuleGroup): string[] => group.params.map((param) => param.key);

/**
 * A migrate's result for a parameter that became a cell: the old value times `factor` under the new
 * key (an amount in semitones or octaves as a share of its row's full scale), left out when it
 * rested at 0 so the new default holds.
 */
export const toCell = (params: ParamValues, from: string, to: string, factor = 1): ParamValues => {
  const value = params[from];
  return typeof value === 'number' && value !== 0 ? { [to]: value * factor } : {};
};

/**
 * The migrate of an instrument whose wheel, LFO, key and velocity amounts became cells. `cells` names
 * what each old parameter became and the factor from its unit to its row's %. The wheel's vibrato
 * keeps its number. The wheel's LFO amount (how much of the LFO it held back at rest) becomes each
 * LFO's Amount and what the wheel adds to it: (1 − a) + a · wheel, as before. A mapping follows its
 * control into the matrix, its range by the same factor.
 */
export function toMatrix(cells: Readonly<Record<string, readonly [string, number]>>, lfos: readonly string[] = ['lfo']) {
  return (stored: ParamValues): { params: ParamValues; renames: Record<string, string>; scales: Record<string, number> } => {
    const { modVibrato, modLfo, ...rest } = stored;
    const params: ParamValues = Object.fromEntries(Object.entries(rest).filter(([key]) => !(key in cells)));
    for (const [from, [to, factor]] of Object.entries(cells)) Object.assign(params, toCell(stored, from, to, factor));
    // Stored only when it left its default (50): the Vibrato cell rests there too.
    if (typeof modVibrato === 'number') params.m_wheel_vibrato = modVibrato;
    if (typeof modLfo === 'number' && modLfo !== 0) {
      for (const lfo of lfos) Object.assign(params, { [`${lfo}Amount`]: 100 - modLfo, [cellKey('wheel', lfo)]: modLfo });
    }
    return {
      params,
      renames: { ...Object.fromEntries(Object.entries(cells).map(([from, [to]]) => [from, to])), modVibrato: 'm_wheel_vibrato', modLfo: cellKey('wheel', lfos[0]) },
      scales: Object.fromEntries(Object.values(cells).map(([to, factor]) => [to, factor])),
    };
  };
}
