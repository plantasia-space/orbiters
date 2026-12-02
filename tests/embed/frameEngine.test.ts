import { describe, expect, it, vi } from 'vitest';
import { createEmbedEngine } from '../../src/embed/module/frameEngine';

vi.mock('../../src/audio/modules/engines/faust/musicalTimeFeed', () => ({ createMusicalTimeFeed: () => ({ update() {}, dispose() {} }) }));
vi.mock('../../src/audio/nativeNodes', () => ({ createLimiter: () => ({ connect() {}, disconnect() {} }) }));
vi.mock('../../src/modules/chain', () => ({ createChain: () => ({
  ready: Promise.resolve(), output: { connect() {} }, slots: [], setClip() {}, allNotesOff() {}, dispose() {},
}) }));

describe('audition frame disposal', () => {
  it('cannot create sources or sleep timers after disposal, even when an unlock completed late', async () => {
    const createOscillator = vi.fn(); const createBufferSource = vi.fn(); const suspend = vi.fn();
    const context = {
      currentTime: 0, sampleRate: 48000, destination: {}, createOscillator, createBufferSource, suspend,
      createGain: () => ({ gain: { setTargetAtTime() {} }, disconnect() {}, connect() {} }),
      createAnalyser: () => ({ disconnect() {}, fftSize: 16 }),
    } as unknown as AudioContext;
    const engine = createEmbedEngine([{ slotId: '1', moduleId: 'ps.delay' }], context);
    await engine.load(); engine.dispose();
    engine.playNative('hits'); engine.playNative('tone'); await engine.playBuffer({} as AudioBuffer);
    engine.stop(); engine.sleep();
    expect(createOscillator).not.toHaveBeenCalled(); expect(createBufferSource).not.toHaveBeenCalled(); expect(suspend).not.toHaveBeenCalled();
  });
});
