/**
 * @file src/ui/react/regions/monitorLayout.ts
 * @description How play's monitor lays out the dimension's Panels that are on: a grid of three
 * columns over the knobs (or one, swiped) and up to two rows, filled in the Panels' order, row by row (1 2 3, then 4 5 6).
 * The room in, the plan to draw out; pure. Every number the layout is tuned by is in `MONITOR_LIMITS`.
 *
 * Rules:
 * - Each Panel has its place, one to a cell, and keeps it: an empty place stays empty, nothing moves
 *   to fill it. The cells are sized for the rows that hold a Panel: one row of Panels takes the
 *   whole height.
 * - A Panel set to Screen shows its screen (the generator, its own picture); one set to Mapping, its
 *   range lines, as many as the cell holds.
 * - Three columns, each centred on its knob, while each is wide enough to read (`threeWidth`). Else
 *   one column as wide as the knobs' row, swiped between the grid's columns (`pages` of them): a
 *   screen at a time, large. Lines alone stay in three columns, on their knobs.
 * - Only when even one column is too small for a screen does every Panel show its lines; a cell too
 *   short for one line, the module's name.
 */
import { PANEL_COLUMNS, PANEL_ROWS } from '../../../rack';

export interface MonitorLimits {
  /** Where the grid hangs from: `top`, just under the header; or `knobs`, standing on their row. */
  from: 'top' | 'knobs';
  /** A screen is never drawn narrower or shorter than this, px. */
  minWidth: number;
  minHeight: number;
  /** Nor wider or taller than this, px: a big stage gives the grid room around its screens, not bigger screens. */
  maxWidth: number;
  maxHeight: number;
  /** A screen's width over its height: never squarer than `minAspect`, never wider than `maxAspect`. */
  minAspect: number;
  maxAspect: number;
  /** Between cells, and around the grid, px. */
  gap: number;
  /** A range line's own height, px: the stylesheet draws it exactly this tall. */
  lineHeight: number;
  /** The most of the stage's height the grid takes. */
  gridHeightShare: number;
  /** Three columns only while each screen is at least this wide, px: narrower, one column, larger. */
  threeWidth: number;
  /** The carousel's page points under the one column, px: its cells leave them this much. */
  dotsHeight: number;
  /** A screen left with less plot than this drops its label and readouts, px. */
  plotWithWords: number;
  /** The row over each picture that names its module, px: as tall as the buttons in its corner (power,
   *  To piano roll, Arm), so none is cut; it stays when the words go. */
  titleHeight: number;
  /** A screen shorter than this draws at the small size, px. */
  compactUnder: number;
  /** A screen this many times `minWidth` shows its module's second picture beside the first. */
  pairWidths: number;
}

export const MONITOR_LIMITS: MonitorLimits = Object.freeze({
  from: 'top',
  minWidth: 160,
  minHeight: 84,
  maxWidth: 720,
  maxHeight: 360,
  minAspect: 1.5,
  maxAspect: 3,
  gap: 12,
  lineHeight: 32,
  gridHeightShare: 0.7,
  threeWidth: 300,
  dotsHeight: 16,
  plotWithWords: 64,
  titleHeight: 18,
  compactUnder: 120,
  pairWidths: 2.2,
});

/** A Panel that is on, as the layout reads it (`MonitorModule` is one). */
export interface LayoutItem {
  id: string;
  /** It shows a picture: its screen, or the generator's own. */
  picture: boolean;
  /** How many range lines it has: what it shows without a picture. */
  lines: number;
}

/** The room the grid has, as measured on the stage, px. */
export interface MonitorRoom {
  /** The knobs' row: the three columns share it. */
  rowWidth: number;
  stageHeight: number;
  /** From the foot of what is above the grid (the header) to the knobs' row. */
  reach: number;
}

/** One Panel's place: its index in the Panels that are on, its cell, and how it shows there. */
export interface MonitorPlace {
  index: number;
  column: number;
  row: number;
  /** Its picture; else its first `lines` range lines. */
  picture: boolean;
  lines: number;
}

export interface MonitorLayout {
  /** The grid's columns (0 1 2), left to right. */
  columns: number[];
  single: boolean;
  /** The columns that hold a Panel: the pages the one column's carousel has. */
  pages: number;
  /** A column's width, px. */
  columnWidth: number;
  /** Every cell's size, px. */
  cell: { width: number; height: number };
  places: MonitorPlace[];
  /** The cells are wide enough for a module's second picture, and short enough for the small size. */
  pair: boolean;
  compact: boolean;
}

/**
 * What the layout depends on of the Panels, as one word: it changes only when a Panel comes, goes,
 * moves or changes between picture and lines, never when a value moves. The view lays out again only then.
 */
export const monitorShape = (items: readonly LayoutItem[]): string => items.map((item) => `${item.id}:${item.picture ? 's' : 'l'}${item.lines}`).join(',');

/**
 * The plan for the grid: `items` are the Panels that have a place, in order (`panelPlaces`: six at
 * most).
 */
export function layoutMonitor(items: readonly LayoutItem[], room: MonitorRoom, limits: MonitorLimits = MONITOR_LIMITS): MonitorLayout {
  const shown = items;
  const pages = Math.min(PANEL_COLUMNS, shown.length);
  const columns = [...Array(PANEL_COLUMNS).keys()];
  // The cells share the rows that hold a Panel: one row of them takes the whole height.
  const rows = Math.min(PANEL_ROWS, Math.max(1, Math.ceil(shown.length / PANEL_COLUMNS)));
  const height = Math.min(room.stageHeight * limits.gridHeightShare, room.reach - 2 * limits.gap);
  const cellIn = (columnWidth: number, columnHeight: number) => {
    const tall = Math.max(0, Math.min((columnHeight + limits.gap) / rows - limits.gap, columnWidth / limits.minAspect, limits.maxHeight));
    const wide = Math.min(limits.maxWidth, tall > 0 && columnWidth / tall > limits.maxAspect ? tall * limits.maxAspect : columnWidth);
    return { columnWidth, tall, wide, pictures: tall >= limits.minHeight && wide >= limits.minWidth };
  };
  const three = cellIn(Math.max(0, room.rowWidth / PANEL_COLUMNS - limits.gap), height);
  // One column of more than one page leaves its page points their row under it.
  const one = cellIn(room.rowWidth, pages > 1 ? height - limits.dotsHeight : height);
  // One column when three are too narrow for anything; or, a screen being there to show, when three would
  // be cramped and one draws it larger (not merely the same size off its knob). Lines stay on their knobs.
  const roomy = three.pictures && three.wide >= limits.threeWidth;
  const single = three.columnWidth < limits.minWidth
    || (!roomy && one.pictures && one.wide > three.wide && shown.some((item) => item.picture));
  const { columnWidth, tall, wide, pictures } = single ? one : three;
  // A cell shorter than one line holds none: its place shows the module's name, cut to the cell.
  const perCell = Math.max(0, Math.floor((tall + limits.gap) / (limits.lineHeight + limits.gap)));
  return {
    columns,
    single,
    pages,
    columnWidth: Math.floor(columnWidth),
    cell: { width: Math.floor(wide), height: Math.floor(tall) },
    places: shown.map((item, index) => ({
      index,
      column: index % PANEL_COLUMNS,
      row: Math.floor(index / PANEL_COLUMNS),
      picture: pictures && item.picture,
      lines: Math.min(item.lines, perCell),
    })),
    pair: pictures && wide >= limits.minWidth * limits.pairWidths,
    compact: pictures && tall < limits.compactUnder,
  };
}
