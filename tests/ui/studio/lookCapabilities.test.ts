import { describe, expect, it, vi } from 'vitest';

import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { isUntied, lookOf, normalizeRack, type RackRecord } from '../../../src/rack/index';
import { resolvePanel } from '../../../src/visual/lookTheme';
import { moonFixtureRack } from '../../fixtures/moonFixtureRack';
import { docWithBodies } from '../../fixtures/withBodies';

const session = () => createStudioSession({ initialDoc: { ...docWithBodies('Test'), rack: normalizeRack(moonFixtureRack())! }, persist: vi.fn() });
const rackOf = (s: ReturnType<typeof session>) => s.getDoc().rack as RackRecord;
const world = (dimension: 'I' | 'II' | 'III' = 'I') => ({ body: 'world' as const, dimension });

describe('the look capabilities', () => {
  it('picks a theme, and every row without a value of its own follows it', () => {
    const s = session();
    s.setLookTheme({ ...world(), theme: 'th-004' });
    const panel = resolvePanel(lookOf(rackOf(s), 'world', 'I').panel);
    expect(panel.theme.label).toBe('Twister');
    expect(panel.colors.primary).toEqual({ value: '#a3004c', own: false });
    expect(panel.fonts.body.font.id).toBe('chakraPetch');
  });

  it('keeps own colours and fonts through a theme change, and × goes back to the theme', () => {
    const s = session();
    s.setLookColor({ ...world(), color: 'secondary', value: '#FF9BD1' });
    s.setLookFont({ ...world(), font: 'title', value: 'spaceMono' });
    s.setLookTheme({ ...world(), theme: 'th-013' });
    let panel = resolvePanel(lookOf(rackOf(s), 'world', 'I').panel);
    expect(panel.colors.secondary).toEqual({ value: '#ff9bd1', own: true });
    expect(panel.fonts.title.font.id).toBe('spaceMono');
    s.setLookColor({ ...world(), color: 'secondary', value: null });
    panel = resolvePanel(lookOf(rackOf(s), 'world', 'I').panel);
    expect(panel.colors.secondary).toEqual({ value: '#164955', own: false });
  });

  it('refuses what a look cannot hold', () => {
    const s = session();
    const before = JSON.stringify(rackOf(s));
    expect(() => s.setLookTheme({ ...world(), theme: 'no-such-theme' })).toThrow();
    expect(() => s.setLookColor({ ...world(), color: 'primary', value: 'red' })).toThrow();
    expect(() => s.setLookFont({ ...world(), font: 'body', value: 'comic' })).toThrow();
    expect(JSON.stringify(rackOf(s))).toBe(before);
  });

  it('unties a dimension, edits only its own look, and tying again drops it (undoable)', () => {
    const s = session();
    s.tieLook({ ...world('II'), part: 'panel', tied: false });
    s.setLookTheme({ ...world('II'), theme: 'th-016' });
    expect(lookOf(rackOf(s), 'world', 'II').panel.theme).toBe('th-016');
    expect(rackOf(s).look.panel.theme).toBeNull();
    s.tieLook({ ...world('II'), part: 'panel', tied: true });
    expect(isUntied(rackOf(s), 'world', 'II', 'panel')).toBe(false);
    s.undo();
    expect(lookOf(rackOf(s), 'world', 'II').panel.theme).toBe('th-016');
  });

  it('describes every look capability', () => {
    const s = session();
    const names = s.capabilities.list().map((d: { name: string }) => d.name).filter((n: string) => n.startsWith('look.'));
    expect(names.sort()).toEqual(['look.setColor', 'look.setFont', 'look.setTheme', 'look.tie']);
  });
});
