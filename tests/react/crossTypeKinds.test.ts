// What each kind of target answers once either kind of control may drive it: a toggle sets a number
// (so it must be readable, and handed back), an axis flips a switch (so it must say its two values).
import { describe, expect, it } from 'vitest';
import { createDrivenTargets } from '../../src/audio/modules/drivenTargets';
import { createDrivenKinds, type DrivenKindsHost } from '../../src/ui/react/engine/drivenKinds';
import type { MixerValues } from '../../src/audio/mainBus';
import type { SceneSlot } from '../../src/visual/scene/runtime';

const V = 'world.I.visual.1';

const STAR = ['STAR::I'];

function fakeVoice() {
  const log: string[] = [];
  const scenes: SceneSlot[] = [{ slotId: V, moduleId: 'ps.testGlow', moduleVersion: '1.0.0', on: true, params: { amount: 40 } } as unknown as SceneSlot];
  let mixer = { worldLevel: 1, moonLevel: 1 } as MixerValues;
  // The voice's transport is left out: no toggle here reads or writes it.
  const host: Omit<DrivenKindsHost, 'transport'> = {
    slots: { slot: () => undefined, read: () => undefined, write: () => undefined },
    scene: (_d, slotId) => scenes.find((s) => s.slotId === slotId),
    scenes: () => scenes,
    storedScene: () => ({}),
    writeScene: (_d, slotId, key, value) => {
      log.push(`scene.${slotId}.${key}=${value}`);
      const scene = scenes.find((s) => s.slotId === slotId)!;
      scene.params = { ...scene.params, [key]: value };
    },
    forgetScene: () => undefined,
    mixer: () => mixer,
    storedMixer: () => ({ worldLevel: 1, moonLevel: 1 }) as MixerValues,
    writeMixer: (values, now) => {
      log.push(`mixer ${JSON.stringify(values)} now=${now}`);
      mixer = { ...mixer, ...values };
    },
    starDimensions: () => STAR,
    isStar: (id) => STAR.includes(id),
    writeBodyAxis: () => undefined,
  };
  return { targets: createDrivenTargets(createDrivenKinds(host as DrivenKindsHost)), log };
}

describe('a toggle sets a number of any kind, and can read it back', () => {
  it("reads a visual slot's knob as it runs, or its default, and writes it", () => {
    const { targets, log } = fakeVoice();
    const scene = targets.of('EW::I', V)!;
    expect(scene.read?.('amount')).toBe(40);
    expect(typeof scene.read?.('amount')).toBe('number');
    scene.write('amount', 90, 'toggle');
    expect(log).toEqual([`scene.${V}.amount=90`]);
    expect(scene.toggle).toBeUndefined();
  });

  it("reads the Main mix as it runs and writes it now when a toggle sets it", () => {
    const { targets, log } = fakeVoice();
    const mixer = targets.of('STAR::I', 'mixer')!;
    expect(mixer.read?.('worldLevel')).toBe(1);
    mixer.write('worldLevel', 0.2, 'toggle');
    mixer.write('moonLevel', 0.5, 'axis');
    expect(log).toEqual(['mixer {"worldLevel":0.2} now=true', 'mixer {"moonLevel":0.5} now=false']);
  });

  it("keeps another body's axis out: it cannot be read back", () => {
    const { targets } = fakeVoice();
    const axis = targets.of('STAR::I', 'world.I')!;
    expect(axis.read).toBeUndefined();
  });
});

describe('an axis flips the switches a kind has', () => {
  it("flips the Main mix's Solo and Mute, not its levels; a visual slot has none", () => {
    const { targets } = fakeVoice();
    const mixer = targets.of('STAR::I', 'mixer')!;
    expect(mixer.toggle?.('moonMute')).toEqual(['off', 'on']);
    expect(mixer.toggle?.('worldSolo')).toEqual(['off', 'on']);
    expect(mixer.toggle?.('worldLevel') ?? null).toBeNull();
    expect(targets.of('EW::I', V)!.toggle).toBeUndefined();
  });
});
