// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createLookRuntime } from '../../src/visual/lookRuntime';
import { normalizeRack, withLookPart, withTie, type RackRecord } from '../../src/rack/index';
import { moonFixtureRack } from '../fixtures/moonFixtureRack';

const record = () => normalizeRack(moonFixtureRack()) as RackRecord;
/** The voice's Ring as the look sees it: it lends the colour, and says whether a record runs it. */
const ring = () => ({ setThemeColor: vi.fn(), setManaged: vi.fn() });
const css = (name: string) => document.documentElement.style.getPropertyValue(name);
const switchTo = (activeDimensionId: string, voiceId: string | null = null) =>
  document.dispatchEvent(new CustomEvent('orbiters:dimension-changed', { detail: { activeDimensionId, voiceId } }));

/** World II with a Panel of its own in the Twister theme. */
function withOwnWorldII(rack: RackRecord): RackRecord {
  const untied = withTie(rack, 'world', 'II', 'panel', false);
  return withLookPart(untied, 'world', 'II', 'panel', { ...untied.look.panel, theme: 'th-004' });
}

describe('the look runtime', () => {
  const runtimes: ReturnType<typeof createLookRuntime>[] = [];
  const make = (voiceId: string | null = null) => {
    const r = ring();
    const runtime = createLookRuntime({ themeRoot: null, ring: r, voiceId });
    runtimes.push(runtime);
    return { runtime, r };
  };
  afterEach(() => runtimes.splice(0).forEach((runtime) => runtime.dispose()));

  it('applies the record\'s look, and follows play\'s World dimension switches', () => {
    const { runtime, r } = make();
    runtime.setRecord(withOwnWorldII(record()), { loaded: true });
    expect(css('--color1')).toBe('#ffffff');
    // A Ring without a colour of its own draws in the look's primary.
    expect(r.setThemeColor).toHaveBeenLastCalledWith('#ffffff');
    switchTo('EW::II');
    expect(css('--color1')).toBe('#a3004c');
    expect(r.setThemeColor).toHaveBeenLastCalledWith('#a3004c');
    // The numerals keep the tied title face.
    expect(css('--orbiters-font-title-tied')).toContain('Orbit');
  });

  it('ignores another tile\'s switches', () => {
    const { runtime } = make('a');
    runtime.setRecord(withOwnWorldII(record()), { loaded: true });
    switchTo('EW::II', 'b');
    expect(css('--color1')).toBe('#ffffff');
  });

  it('applies a new Orbiter again even when its look is the same, and hands the Ring back without a record', () => {
    const { runtime, r } = make();
    runtime.setRecord(record(), { loaded: true });
    document.documentElement.style.setProperty('--color1', '#123456'); // written over meanwhile
    runtime.setRecord(record(), { loaded: true });
    expect(css('--color1')).toBe('#ffffff');
    // A record runs the Ring through its visual racks; without one it is the Ring every World drew.
    expect(r.setManaged).toHaveBeenLastCalledWith(true);
    runtime.setRecord(null, { loaded: true });
    expect(r.setManaged).toHaveBeenLastCalledWith(false);
    expect(r.setThemeColor).toHaveBeenLastCalledWith(null);
    expect(css('--orbiters-font-title-tied')).toBe('');
  });

  it('shows what the Studio picks while it drives, then play\'s dimension again', () => {
    const { runtime } = make();
    const rack = withOwnWorldII(record());
    runtime.setRecord(rack, { loaded: true });
    runtime.drive(true);
    runtime.show('world', 'II');
    expect(css('--color1')).toBe('#a3004c');
    switchTo('EW::I'); // play moved meanwhile: noted, not shown
    expect(css('--color1')).toBe('#a3004c');
    runtime.drive(false);
    expect(css('--color1')).toBe('#ffffff');
  });

  it('says which World dimension is on show: the one picked, or play\'s while the Studio shows another body', () => {
    const { runtime } = make();
    runtime.setRecord(record(), { loaded: true });
    expect([runtime.showsWorld('I'), runtime.showsWorld('II')]).toEqual([true, false]);
    switchTo('EW::II');
    expect([runtime.showsWorld('I'), runtime.showsWorld('II')]).toEqual([false, true]);
    runtime.drive(true);
    runtime.show('world', 'I');
    expect(runtime.showsWorld('I')).toBe(true);
    // The Moon picked on the Studio's stage: the World dimension play is on keeps its Ring.
    runtime.show('moon', 'I');
    expect([runtime.showsWorld('I'), runtime.showsWorld('II')]).toEqual([false, true]);
  });
});
