// Play's monitor layout: the Panels that are on, in their order, row by row in three columns and up to
// two rows; every cell one size; screens or lines; three columns or one, larger.
import { describe, expect, it } from 'vitest';
import { MONITOR_LIMITS, layoutMonitor, monitorShape, type LayoutItem, type MonitorRoom } from '../../src/ui/react/regions/monitorLayout';

const L = MONITOR_LIMITS;
/** The limits with no largest screen: for the cells' own geometry. */
const U = { ...L, maxWidth: Infinity, maxHeight: Infinity };
/** And with three columns kept however narrow. */
const L3 = { ...U, threeWidth: 0 };
const screen = (id: string, lines = 1): LayoutItem => ({ id, picture: true, lines });
const mapping = (id: string, lines = 2): LayoutItem => ({ id, picture: false, lines });
/** A stage that leaves columns `width` px wide and the grid `height` px tall. */
const room = (width: number, height: number): MonitorRoom => ({ rowWidth: (width + L.gap) * 3, stageHeight: 1e5, reach: height + 2 * L.gap });
const where = (layout: ReturnType<typeof layoutMonitor>) => layout.places.map((place) => `${place.column}${place.row}${place.picture ? 's' : `l${place.lines}`}`);

describe('monitor layout', () => {
  it('fills the places in order, row by row: 1 2 3 on top, then 4 5 6', () => {
    const layout = layoutMonitor(['a', 'b', 'c', 'd', 'e'].map((id) => screen(id)), room(449, 535));
    expect(layout.columns).toEqual([0, 1, 2]);
    expect(where(layout)).toEqual(['00s', '10s', '20s', '01s', '11s']);
  });

  it('sizes the cells for the rows that hold a Panel: one row takes the whole height', () => {
    const three = layoutMonitor(['a', 'b', 'c'].map((id) => screen(id)), room(900, 535), U);
    const four = layoutMonitor(['a', 'b', 'c', 'd'].map((id) => screen(id)), room(900, 535), U);
    expect(three.cell.height).toBe(535);
    expect(four.cell.height).toBe(Math.floor((535 + L.gap) / 2 - L.gap));
  });

  it('never draws a cell squarer than the limit, nor wider', () => {
    expect(layoutMonitor([screen('a')], room(240, 900), L3).cell).toEqual({ width: 240, height: Math.floor(240 / L.minAspect) });
    const wide = layoutMonitor([screen('a')], room(900, 240), L3);
    expect(wide.cell.width).toBe(Math.floor(wide.cell.height * L.maxAspect));
  });

  it('keeps a Panel switched between its screen and its lines in its place, the same size', () => {
    const asScreen = layoutMonitor([screen('a'), screen('b')], room(449, 535));
    const asLines = layoutMonitor([screen('a'), mapping('b')], room(449, 535));
    expect(asLines.cell).toEqual(asScreen.cell);
    expect(where(asLines)).toEqual(['00s', '10l2']);
  });

  it('shows every Panel as its lines only when even one column is too short for a screen, as many as it holds', () => {
    const layout = layoutMonitor([screen('a', 3), mapping('b', 5)], room(240, 70));
    const tall = 70;
    const holds = Math.floor((tall + L.gap) / (L.lineHeight + L.gap));
    expect(where(layout)).toEqual([`00l${Math.min(3, holds)}`, `10l${Math.min(5, holds)}`]);
    expect(layout.pair).toBe(false);
    expect(layout.compact).toBe(false);
  });

  it('says when three columns would be too narrow: the row wide, one column at a time, as many pages as columns hold Panels', () => {
    const narrow: MonitorRoom = { rowWidth: 360, stageHeight: 844, reach: 500 };
    const items = ['a', 'b', 'c', 'd'].map((id) => screen(id));
    const layout = layoutMonitor(items, narrow);
    expect(layout.single).toBe(true);
    expect(layout.columnWidth).toBe(360);
    expect(layout.pages).toBe(3);
    expect(layoutMonitor(items.slice(0, 2), narrow).pages).toBe(2);
  });

  it('says when the cells fit a second picture, and when they are small', () => {
    expect(layoutMonitor([screen('a')], room(400, 535)).pair).toBe(true);
    expect(layoutMonitor([screen('a')], room(250, 535), L3).pair).toBe(false);
    expect(layoutMonitor([screen('a')], room(250, 100), L3).compact).toBe(true);
  });

  it('takes one column, larger, when three would be cramped: two Orbiters side by side at 1080p', () => {
    const wideShort: MonitorRoom = { rowWidth: 879, stageHeight: 480, reach: 275 };
    const layout = layoutMonitor(['a', 'b', 'c'].map((id) => screen(id)), wideShort);
    expect(layout.single).toBe(true);
    expect(where(layout)).toEqual(['00s', '10s', '20s']);
    // Larger than a third of the row, never past the largest screen.
    expect(layout.cell.height).toBe(275 - 2 * L.gap - L.dotsHeight);
    expect(layout.cell.width).toBeGreaterThan(600);
    expect(layout.cell.width).toBeLessThanOrEqual(L.maxWidth);
  });

  it('takes one column, larger, in a tall stage too', () => {
    const tall: MonitorRoom = { rowWidth: 872, stageHeight: 1570, reach: 1190 };
    const layout = layoutMonitor(['a', 'b', 'c'].map((id) => screen(id)), tall);
    expect(layout.single).toBe(true);
    expect(layout.cell.width).toBe(L.maxWidth);
  });

  it('leaves the one column\'s page points their row, only when there is more than one page', () => {
    const wideShort: MonitorRoom = { rowWidth: 879, stageHeight: 480, reach: 275 };
    expect(layoutMonitor([screen('a'), screen('b')], wideShort, U).cell.height).toBe(275 - 2 * L.gap - L.dotsHeight);
    expect(layoutMonitor([screen('a')], wideShort, U).cell.height).toBe(275 - 2 * L.gap);
  });

  it('never draws a screen larger than the largest: a big stage leaves room around them', () => {
    const big: MonitorRoom = { rowWidth: 2300, stageHeight: 2000, reach: 1400 };
    const layout = layoutMonitor(['a', 'b', 'c'].map((id) => screen(id)), big);
    expect(layout.single).toBe(false);
    expect(layout.cell).toEqual({ width: L.maxWidth, height: L.maxHeight });
  });

  it('keeps three columns while each screen is wide enough to read', () => {
    const desktop: MonitorRoom = { rowWidth: 1325, stageHeight: 900, reach: 736 };
    const layout = layoutMonitor(['a', 'b', 'c'].map((id) => screen(id)), desktop);
    expect(layout.single).toBe(false);
    expect(layout.cell.width).toBeGreaterThanOrEqual(L.threeWidth);
  });

  it('keeps three columns when one would draw its screen no larger, only off its knob', () => {
    // So short a grid that every cell is as wide as its height allows, in three columns or one.
    const short: MonitorRoom = { rowWidth: 1325, stageHeight: 900, reach: 120 };
    const layout = layoutMonitor(['a', 'b', 'c'].map((id) => screen(id)), short);
    expect(layout.cell.width).toBeLessThan(L.threeWidth);
    expect(layout.single).toBe(false);
    expect(where(layout)).toEqual(['00s', '10s', '20s']);
  });

  it('keeps lines alone in three columns, on their knobs', () => {
    const wideShort: MonitorRoom = { rowWidth: 879, stageHeight: 480, reach: 275 };
    expect(layoutMonitor([mapping('a'), mapping('b')], wideShort).single).toBe(false);
  });

  it('changes its shape word only when a Panel comes, goes, moves or switches', () => {
    const items = [screen('a'), mapping('b')];
    expect(monitorShape(items)).toBe(monitorShape([screen('a'), mapping('b')]));
    expect(monitorShape(items)).not.toBe(monitorShape([mapping('b'), screen('a')]));
    expect(monitorShape(items)).not.toBe(monitorShape([screen('a'), screen('b', 2)]));
  });
});
