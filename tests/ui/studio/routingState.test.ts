import { describe, expect, it } from 'vitest';

import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { routingStateOf } from '../../../src/ui/react/studio/dimensions/routingState';
import { isChannel } from '../../../src/rack/constants';
import { docWithBodies } from '../../fixtures/withBodies';

type Session = ReturnType<typeof session>;
type Body = 'world' | 'moon';
const session = () => createStudioSession({ initialDoc: docWithBodies('Test'), persist: () => {} });
const rack = (s: Session) => s.docStore.getSnapshot().doc.rack;
const state = (s: Session) => routingStateOf(rack(s));
/** Sets a value on a dimension's Channel. */
function channel(s: Session, body: Body, dimension: string, key: string, value: number | string) {
  const slot = rack(s).bodies[body]!.dimensions.find((d: { id: string }) => d.id === dimension)!.sound.rack.find(isChannel)!;
  s.setModuleParam({ body, dimension, slotId: slot.slotId, key, value }, 'commit');
}
const grow = (s: Session, body: Body, ids: string[]) => ids.forEach((dimension) => s.setDimensionEnabled({ body, dimension, enabled: true }));

describe('what the routing diagrams draw', () => {
  it('reads each ring from its channel: Level in the World, Level and Pan in the Moon', () => {
    const s = session();
    channel(s, 'world', 'I', 'level', -3);
    channel(s, 'moon', 'I', 'level', -6);
    channel(s, 'moon', 'I', 'pan', -20);
    expect(state(s).world.I.caption).toBe('−3 dB');
    expect(state(s).moon.I.caption).toBe('−6 dB · L 20');
  });

  it('lists a send with its value and Pre or Post; a Moon that holds nothing still takes it, it just returns nothing', () => {
    const s = session();
    channel(s, 'world', 'I', 'sendI', -6);
    expect(state(s).moonSilent).toBe(true);
    expect(state(s).sends).toEqual([{ from: 'I', to: 'I', value: '−6 dB', pre: false, live: true }]);
    s.addModule({ body: 'moon', dimension: 'I', moduleId: 'ps.filters' });
    expect(state(s).moonSilent).toBe(false);
    expect(state(s).sends[0].live).toBe(true);
    // The same send, as each ring's box: what I sends, and what reaches Moon I.
    expect(state(s).world.I.sends).toEqual([{ label: '→ I', value: '−6 dB', pre: false, live: true }]);
    expect(state(s).moon.I.sends).toEqual([{ label: 'I', value: '−6 dB', pre: false, live: true }]);
  });

  it('keeps a Pre send alive with the Level off, and silences a Post one', () => {
    const s = session();
    s.addModule({ body: 'moon', dimension: 'I', moduleId: 'ps.filters' });
    channel(s, 'world', 'I', 'sendI', -6);
    channel(s, 'world', 'I', 'level', -60);
    expect(state(s).sends[0].live).toBe(false);
    channel(s, 'world', 'I', 'tap', 'pre');
    expect(state(s).sends[0]).toMatchObject({ pre: true, live: true });
  });

  it('draws a muted Channel muted, its sends silent; the Main mix names a body it keeps out', () => {
    const s = session();
    s.addModule({ body: 'moon', dimension: 'I', moduleId: 'ps.filters' });
    channel(s, 'world', 'I', 'sendI', -6);
    channel(s, 'world', 'I', 'mute', 'on');
    expect(state(s).world.I.state).toBe('muted');
    expect(state(s).sends[0].live).toBe(false);
    channel(s, 'world', 'I', 'mute', 'off');
    channel(s, 'moon', 'I', 'mute', 'on');
    expect(state(s).sends[0].live).toBe(false);
    s.setMixerParam({ key: 'worldMute', value: 'on' }, 'commit');
    expect(state(s).mix.world).toBe('muted');
    expect(state(s).mix.moon).not.toBe('muted');
  });

  it('keeps a send to a switched-off Moon dimension, silent, and draws the dimension off', () => {
    const s = session();
    s.addModule({ body: 'moon', dimension: 'I', moduleId: 'ps.filters' });
    channel(s, 'world', 'I', 'sendIII', -3);
    expect(state(s).sends).toEqual([{ from: 'I', to: 'III', value: '−3 dB', pre: false, live: false }]);
    expect(state(s).moon.III.state).toBe('off');
    expect(state(s).moon.III.sends).toHaveLength(1);
  });

  it('silences the rest under a World Solo and leaves the soloed one a direct way out', () => {
    const s = session();
    s.setDimensionEnabled({ body: 'world', dimension: 'II', enabled: true });
    s.addModule({ body: 'moon', dimension: 'I', moduleId: 'ps.filters' });
    channel(s, 'world', 'I', 'solo', 'on');
    channel(s, 'world', 'I', 'sendI', 0);
    channel(s, 'world', 'II', 'sendI', 0);
    const st = state(s);
    expect(st.world.I.solo).toBe(true);
    expect(st.world.II.state).toBe('muted');
    expect(st.soloDirect.world).toEqual(['I']);
    expect(st.soloed.world).toEqual(['I']);
    expect(st.sends.map((send) => [send.from, send.live])).toEqual([['I', true], ['II', false]]);
  });

  it('treats every dimension soloed as none soloed', () => {
    const s = session();
    s.setDimensionEnabled({ body: 'world', dimension: 'II', enabled: true });
    channel(s, 'world', 'I', 'solo', 'on');
    channel(s, 'world', 'II', 'solo', 'on');
    expect(state(s).soloed.world).toEqual([]);
    expect(state(s).world.II.state).not.toBe('muted');
  });

  it('applies the same rule to the Moon: a soloed earlier dimension returns directly, a send into a muted one is silent', () => {
    const s = session();
    grow(s, 'moon', ['II']);
    s.setRouting({ body: 'moon', stages: [['I'], ['II']] });
    s.addModule({ body: 'moon', dimension: 'I', moduleId: 'ps.filters' });
    s.addModule({ body: 'moon', dimension: 'II', moduleId: 'ps.filters' });
    channel(s, 'moon', 'I', 'solo', 'on');
    channel(s, 'world', 'I', 'sendII', -6);
    const st = state(s);
    expect(st.soloDirect.moon).toEqual(['I']);
    expect(st.moon.II.state).toBe('muted');
    expect(st.sends[0].live).toBe(false);
  });

  it('tells an empty dimension in a Moon with effects elsewhere (it passes through) from an empty Moon', () => {
    const s = session();
    grow(s, 'moon', ['II']);
    s.setRouting({ body: 'moon', stages: [['I'], ['II']] });
    s.addModule({ body: 'moon', dimension: 'I', moduleId: 'ps.filters' });
    expect(state(s).moon.II).toMatchObject({ state: 'empty', passes: true });
    expect(state(s).moonSilent).toBe(false);
    const empty = session();
    expect(state(empty).moon.I).toMatchObject({ state: 'empty', passes: false });
    expect(state(empty).moonSilent).toBe(true);
  });

  it("reads the Main mix's stored levels", () => {
    expect(state(session()).mix).toEqual({ world: '0 dB', moon: '−3 dB' });
  });
});
