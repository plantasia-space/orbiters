import { describe, expect, it } from 'vitest';
import { createDrivenTargets } from '../../src/audio/modules/drivenTargets';
import { createDrivenKinds, type DrivenKindsHost } from '../../src/ui/react/engine/drivenKinds';
import type { MixerValues } from '../../src/audio/mainBus';
import type { SceneSlot } from '../../src/visual/scene/runtime';

const V = 'world.I.visual.1';

const STAR = ['STAR::I', 'STAR::II'];

/** The voice in miniature: records every write the kinds make. */
function fakeVoice() {
  const log: string[] = [];
  const scenes: SceneSlot[] = [{ slotId: V, moduleId: 'ps.testGlow', moduleVersion: '1.0.0', on: true, params: { amount: 40 } } as unknown as SceneSlot];
  const stored: Record<string, number> = { amount: 10 };
  let mixer = { worldLevel: 1, moonLevel: 1 } as MixerValues;
  const running = { play: false, stop: true, loop: true, rec: false };
  const host: DrivenKindsHost = {
    slots: { slot: () => undefined, read: () => undefined, write: () => undefined },
    scene: (_d, slotId) => scenes.find((s) => s.slotId === slotId),
    scenes: () => scenes,
    storedScene: () => stored,
    writeScene: (_d, slotId, key, value) => {
      log.push(`scene.${slotId}.${key}=${value}`);
      const scene = scenes.find((s) => s.slotId === slotId)!;
      scene.params = { ...scene.params, [key]: value };
    },
    forgetScene: (_d, slotId, key) => void log.push(`scene.${slotId}.${key} forgotten`),
    mixer: () => mixer,
    storedMixer: () => ({ worldLevel: 0.5, moonLevel: 1 }) as MixerValues,
    writeMixer: (values, now) => {
      log.push(`mixer ${JSON.stringify(values)} now=${now}`);
      mixer = { ...mixer, ...values };
    },
    starDimensions: () => STAR,
    isStar: (id) => STAR.includes(id),
    writeBodyAxis: (body, at, axis, value) => void log.push(`axis.${body}.${at}.${axis}=${value}`),
    transport: {
      read: (key) => running[key],
      write: (key, on) => {
        log.push(`transport.${key}=${on}`);
        running[key] = on;
      },
    },
  };
  return { targets: createDrivenTargets(createDrivenKinds(host)), log, scenes };
}

const only = (log: string[], prefix: string) => log.filter((line) => line.startsWith(prefix));

describe('the visual slot a mapping names', () => {
  it('drives its live numbers and writes them to its slot, with no switches', () => {
    const { targets, log } = fakeVoice();
    const target = targets.of('EW::I', V)!;
    expect(target.axis('amount')?.param.key).toBe('amount');
    expect(target.axis('nope')).toBeUndefined();
    expect(target.toggle).toBeUndefined();
    target.write('amount', 70, 'axis');
    expect(log).toEqual([`scene.${V}.amount=70`]);
  });

  it('is nothing in a dimension that does not hold the slot', () => {
    expect(fakeVoice().targets.of('EW::I', 'world.I.visual.9')).toBeUndefined();
  });

  it('gives a knob the rack value once no axis drives it, and leaves a driven one', () => {
    const { targets, log } = fakeVoice();
    targets.release('EW::I', () => true);
    expect(only(log, 'scene')).toEqual([]);
    targets.release('EW::I', () => false);
    expect(only(log, 'scene')).toEqual([`scene.${V}.amount=10`]);
  });
});

describe("the Star's Main mix and the other bodies' axes", () => {
  it('belong to the Star only', () => {
    const { targets } = fakeVoice();
    expect([targets.of('EW::I', 'mixer'), targets.of('EW::I', 'world.II')]).toEqual([undefined, undefined]);
    expect(targets.of('STAR::I', 'mixer')!.axis('worldLevel')?.param.key).toBe('worldLevel');
    expect(targets.of('STAR::I', 'mixer')!.axis('gain')).toBeUndefined();
  });

  it('writes the mixer as an axis moves it, the UI told once a frame', () => {
    const { targets, log } = fakeVoice();
    targets.of('STAR::I', 'mixer')!.write('worldLevel', 0.8, 'axis');
    expect(log).toEqual(['mixer {"worldLevel":0.8} now=false']);
  });

  it("gives back a mixer value only when no Star dimension's axes drive it", () => {
    const { targets, log } = fakeVoice();
    targets.of('STAR::I', 'mixer')!.write('worldLevel', 0.8, 'axis');
    log.length = 0;
    targets.release('STAR::I', (id, module, key) => id === 'STAR::II' && module === 'mixer' && key === 'worldLevel');
    expect(only(log, 'mixer')).toEqual([]);
    targets.release('STAR::I', () => false);
    expect(only(log, 'mixer')).toEqual(['mixer {"worldLevel":0.5} now=true']);
    // A dimension of another body has nothing of the mixer to give back.
    log.length = 0;
    targets.release('EW::I', () => false);
    expect(only(log, 'mixer')).toEqual([]);
  });

  it("drives another body's axis only when its own axis moves, and never gives it back", () => {
    const { targets, log } = fakeVoice();
    const target = targets.of('STAR::I', 'world.II')!;
    expect(target.axis('x')).toMatchObject({ onMove: true });
    expect(target.axis('w')).toBeUndefined();
    target.write('x', 0.25, 'axis');
    expect(log).toEqual(['axis.world.II.x=0.25']);
    log.length = 0;
    targets.release('STAR::I', () => false);
    expect(log.filter((line) => line.startsWith('axis'))).toEqual([]);
  });
});

describe('the transport a mapping names', () => {
  it('is a switch of any dimension, never a number an axis drives', () => {
    const { targets } = fakeVoice();
    for (const dimension of ['EW::I', 'STAR::I']) {
      const target = targets.of(dimension, 'transport')!;
      expect(target.axis('loop')).toBeUndefined();
      expect(target.toggle?.('loop')).toEqual([0, 1]);
      expect(target.toggle?.('stop')).toEqual([0, 1]);
      expect(target.toggle?.('tempo')).toBeNull();
    }
  });

  it('reads as it runs and writes on or off through the voice', () => {
    const { targets, log } = fakeVoice();
    const target = targets.of('EW::I', 'transport')!;
    expect(target.read?.('loop')).toBe(1);
    expect(target.read?.('play')).toBe(0);
    target.write('play', 1, 'toggle');
    target.write('loop', 0, 'toggle');
    expect(log).toEqual(['transport.play=true', 'transport.loop=false']);
    expect(target.read?.('play')).toBe(1);
    expect(target.read?.('loop')).toBe(0);
  });

  it('writes nothing for a name that is no switch of it', () => {
    const { targets, log } = fakeVoice();
    targets.of('EW::I', 'transport')!.write('tempo', 1, 'toggle');
    expect(log).toEqual([]);
  });
});
