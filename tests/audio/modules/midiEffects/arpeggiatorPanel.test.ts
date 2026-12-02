// @vitest-environment node
/** The Arpeggiator's panel from its definition alone (the library renders it: its own tests). */
import { describe, it, expect } from 'vitest';
import arpeggiatorModule from '../../../../src/audio/modules/midi-effects/arpeggiator/latest';
import { modulePanelProps } from '../../../../src/audio/modules/panel';

const context = { held: [{ key: 60, vel: 100 }, { key: 64, vel: 100, latched: true }], transport: { beats: 0.3, running: true, bar: { n: 4, d: 1 } } };

describe("the Arpeggiator's panel", () => {
  it('is one tile of four icon tabs, with Hold and Grid as pads', () => {
    const props = modulePanelProps(arpeggiatorModule, {}, { context });
    expect(props.groups.map((g) => g.id)).toEqual(['play', 'switches']);
    const play = props.groups[0];
    expect(play).toMatchObject({ tabs: true, steady: true, tabLabels: 'selected' });
    expect(play.pages!.map((p) => p.title)).toEqual(['Play', 'Shift', 'Velocity', 'Cycle']);
    // Rate is the module's primary: the Play page's 88 px knob, first.
    expect([play.pages![0].hero!.id, ...play.pages![0].controls.map((c) => c.id)]).toEqual(['rate', 'gate', 'swing']);
    const pads = props.groups[1].modes as readonly { id?: string; big?: boolean }[];
    expect(pads.map((m) => [m.id, m.big])).toEqual([['hold', true], ['grid', true]]);
  });

  it('dims Fixed at Played 100 %, and Repeats while Restart is Off; Distance leaves its place with inversions', () => {
    const velocity = modulePanelProps(arpeggiatorModule, {}, {}).groups[0].pages![2].controls;
    expect(velocity.find((c) => c.id === 'velFixed')!.na).toBe(true);
    expect(modulePanelProps(arpeggiatorModule, { velAmount: 60 }, {}).groups[0].pages![2].controls.find((c) => c.id === 'velFixed')!.na).toBe(false);
    expect(modulePanelProps(arpeggiatorModule, {}, {}).groups[0].pages![3].controls.find((c) => c.id === 'repeats')!.na).toBe(true);
    const shift = modulePanelProps(arpeggiatorModule, { shiftMode: 'inversions' }, {}).groups[0].pages![1].controls;
    expect(shift.map((c) => [c.id, !!c.empty])).toEqual([['distance', true], ['steps', false]]);
    expect(modulePanelProps(arpeggiatorModule, { gate: 120 }, {}).groups[0].pages![0].controls.find((c) => c.id === 'gate')!.label).toBe('Legato');
  });
});
