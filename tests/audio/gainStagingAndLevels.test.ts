// @vitest-environment node
/**
 * Input/output gain staging and the level taps that meter them.
 *
 * The parts pinned here are the ones that break SILENTLY — a meter that reads zero forever, or a
 * gain stage that quietly drops out of the chain when the effects rack is rebuilt. Both look fine
 * on screen until you play something, so they are worth a test rather than an eyeball.
 *
 * The real audio-graph build needs an AudioContext and stays browser-verified; these exercise the
 * routing decisions on a bare instance with fake nodes, the same way the terminal-output seam is
 * tested.
 */
import { describe, it, expect, vi } from 'vitest';
import { createLevelTap } from '../../src/audio/levelTap';
import { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';
import { initializeRootParams } from '../../src/orbiter/baseFlow/rootParams';
import { ParameterManager } from '../../src/core/ParameterManager';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

/** An analyser whose window is whatever samples the test hands it. */
function fakeContext(samples: Loose): Loose {
  const analyser = {
    fftSize: 256,
    smoothingTimeConstant: 1,
    getFloatTimeDomainData(target: Loose) {
      for (let i = 0; i < target.length; i += 1) target[i] = samples[i % samples.length];
    },
  };
  return {
    analyser,
    createAnalyser: () => analyser,
  };
}

function fakeNode(): Loose {
  const connected: Loose[] = [];
  const disconnected: Loose[] = [];
  return {
    connected,
    disconnected,
    connect(target: Loose) { connected.push(target); return target; },
    disconnect(target: Loose) { disconnected.push(target ?? '__ALL__'); },
  };
}

describe('createLevelTap', () => {
  it('reports the loudest sample in the window, not its average — a meter must show transients', () => {
    const context = fakeContext([0.02, 0.02, 0.9, 0.02]);
    expect(createLevelTap(context, fakeNode())!.read()).toBeCloseTo(0.9, 6);
  });

  it('returns the raw window with no hold — the meter owns its own ballistics', () => {
    const context = fakeContext([1, 1, 1, 1]);
    const tap = createLevelTap(context, fakeNode());
    expect(tap!.read()).toBeCloseTo(1, 6);
    context.analyser.getFloatTimeDomainData = (t: Float32Array) => t.fill(0);
    expect(tap!.read()).toBe(0);
  });

  it('a tap that cannot be wired is null, and a failing read is 0 — never a thrown error into audio', () => {
    expect(createLevelTap(null as Loose, fakeNode() as Loose)).toBeNull();
    expect(createLevelTap(fakeContext([0]), null)).toBeNull();

    const context = fakeContext([1]);
    const tap = createLevelTap(context, fakeNode());
    context.analyser.getFloatTimeDomainData = () => { throw new Error('detached'); };
    expect(tap!.read()).toBe(0);
  });

  it('dispose detaches the analyser from the node it was reading', () => {
    const context = fakeContext([1]);
    const source = fakeNode();
    const tap = createLevelTap(context, source);
    expect(source.connected).toContain(context.analyser);
    tap!.dispose();
    expect(source.disconnected).toContain(context.analyser);
  });
});

describe('AudioEngineAdapter._connectSourceStageTo', () => {
  function bareAdapter() {
    const adapter = Object.create(AudioEngineAdapter.prototype);
    Object.assign(adapter, {
      normalizationGain: fakeNode(),
      inputLevelGain: fakeNode(),
      _inputStageTarget: null,
    });
    return adapter;
  }

  it('puts the input gain between the source and whatever comes next', () => {
    const adapter = bareAdapter();
    const effects = fakeNode();

    adapter._connectSourceStageTo(effects);

    expect(adapter.normalizationGain.connected).toEqual([adapter.inputLevelGain]);
    expect(adapter.inputLevelGain.connected).toEqual([effects]);
  });

  it('drops only the PREVIOUS downstream edge on a rewire — a blanket disconnect would take the level tap with it', () => {
    const adapter = bareAdapter();
    const first = fakeNode();
    const second = fakeNode();

    adapter._connectSourceStageTo(first);
    adapter._connectSourceStageTo(second);

    // Named target only. '__ALL__' here would mean the analyser branch was silently torn off and
    // the input meter would read zero forever after the first effects change.
    expect(adapter.inputLevelGain.disconnected).toEqual([first]);
    expect(adapter.inputLevelGain.disconnected).not.toContain('__ALL__');
    expect(adapter.inputLevelGain.connected).toEqual([first, second]);
  });

  it('re-pointing at the SAME target does not churn the graph', () => {
    const adapter = bareAdapter();
    const target = fakeNode();

    adapter._connectSourceStageTo(target);
    adapter._connectSourceStageTo(target);

    expect(adapter.inputLevelGain.connected).toEqual([target]);
    expect(adapter.inputLevelGain.disconnected).toEqual([]);
  });

  it('falls back to a direct connection when there is no input gain stage', () => {
    const adapter = bareAdapter();
    adapter.inputLevelGain = null;
    const target = fakeNode();

    adapter._connectSourceStageTo(target);

    expect(adapter.normalizationGain.connected).toEqual([target]);
  });
});

describe('AudioEngineAdapter._rewireGlobalChain — source stage without a buffer player', () => {
  // The streaming backend exposes no `.player`; it joins the graph through setInputNode. If the
  // source stage were only wired inside the player branch, a streamed track would bypass the input
  // trim entirely — the IN fader would do nothing and its meter would read zero, silently.
  function streamingAdapter() {
    const adapter = Object.create(AudioEngineAdapter.prototype);
    Object.assign(adapter, {
      playback: {},               // no `player` — this is the streaming case
      normalizationGain: fakeNode(),
      inputLevelGain: fakeNode(),
      bodyLevelGain: fakeNode(),
      masterGain: fakeNode(),
      _dimensionChains: new Map<Loose, Loose>(),
      _dimensionOrder: [],
      _inputStageTarget: null,
    });
    return adapter;
  }

  it('wires normalizationGain → inputLevelGain → master even with no player', () => {
    const adapter = streamingAdapter();

    adapter._rewireGlobalChain();

    expect(adapter.normalizationGain.connected).toEqual([adapter.inputLevelGain]);
    expect(adapter.inputLevelGain.connected).toEqual([adapter.bodyLevelGain]);
  });

  it('wires the input stage into the first effects chain with no player', () => {
    const adapter = streamingAdapter();
    const chain = { dimensionId: 'EW::I', inputGain: fakeNode(), outputGain: fakeNode(), strip: { soloed: () => false, setGates() {}, setDirectTarget() {} } };
    adapter._dimensionChains.set('EW::I', chain);
    adapter._dimensionOrder = ['EW::I'];

    adapter._rewireGlobalChain();

    expect(adapter.inputLevelGain.connected).toEqual([chain.inputGain]);
    expect(chain.outputGain.connected).toContain(adapter.bodyLevelGain);
  });
});

describe('AudioEngineAdapter.getChannelLevel', () => {
  it('reads the tap for the requested stage, and is 0 before the taps exist', () => {
    const adapter = Object.create(AudioEngineAdapter.prototype);
    Object.assign(adapter, {
      _inputLevelTap: { read: () => 0.25 },
      _outputLevelTap: { read: () => 0.75 },
    });
    expect(adapter.getChannelLevel('input')).toBeCloseTo(0.25, 6);
    expect(adapter.getChannelLevel('output')).toBeCloseTo(0.75, 6);

    Object.assign(adapter, { _inputLevelTap: null, _outputLevelTap: null });
    expect(adapter.getChannelLevel('input')).toBe(0);
    expect(adapter.getChannelLevel('output')).toBe(0);
  });
});

describe('root gain parameters', () => {
  const AXIS = { min: -60, max: 6 };

  it('registers BOTH gain stages on the one shared dB axis', () => {
    const pm = new ParameterManager();
    initializeRootParams(pm, {});

    ['input-gain-deck-i', 'premix-deck-i'].forEach((key) => {
      const param = pm.getParameter(key);
      expect(param, `${key} should be registered`).toBeTruthy();
      expect(param!.min).toBe(AXIS.min);
      expect(param!.max).toBe(AXIS.max);
      expect(pm.getRawValue(key)).toBe(0); // unity by default
      // Reset (double-click / keypad) must land on UNITY, not the bottom of the fader.
      expect(param!.defaultValue).toBe(0);
    });
  });

  it('keeps the reset value at unity even when the orbiter was saved at another level', () => {
    const pm = new ParameterManager();
    initializeRootParams(pm, {
      orbiter: { orbiterParams: { 'premix-deck-i': { value: -20 }, 'input-gain-deck-i': { value: 4 } } },
    });

    // The saved level is where the fader STARTS; it is not what "reset" means.
    expect(pm.getRawValue('premix-deck-i')).toBeCloseTo(-20, 6);
    expect(pm.getParameter('premix-deck-i')!.defaultValue).toBe(0);
    expect(pm.getRawValue('input-gain-deck-i')).toBeCloseTo(4, 6);
    expect(pm.getParameter('input-gain-deck-i')!.defaultValue).toBe(0);
  });

  it('takes a saved level but NOT a saved range — the fader and the meter share one scale', () => {
    const pm = new ParameterManager();
    initializeRootParams(pm, {
      orbiter: {
        orbiterParams: {
          'premix-deck-i': { value: -12, min: -60, max: 12 },
          'input-gain-deck-i': { value: 3 },
        },
      },
    });

    expect(pm.getRawValue('premix-deck-i')).toBeCloseTo(-12, 6);
    expect(pm.getRawValue('input-gain-deck-i')).toBeCloseTo(3, 6);
    // The saved -60/+12 range is ignored: a per-orbiter axis would put the handle and the metering
    // on different scales, and would change what a learned MIDI CC maps to.
    expect(pm.getParameter('premix-deck-i')!.min).toBe(AXIS.min);
    expect(pm.getParameter('premix-deck-i')!.max).toBe(AXIS.max);
  });

  it('clamps a saved level from outside the axis instead of registering an unreachable value', () => {
    const pm = new ParameterManager();
    initializeRootParams(pm, {
      orbiter: { orbiterParams: { 'premix-deck-i': { value: -90 }, 'input-gain-deck-i': { value: 24 } } },
    });

    expect(pm.getRawValue('premix-deck-i')).toBe(AXIS.min);
    expect(pm.getRawValue('input-gain-deck-i')).toBe(AXIS.max);
  });
});

describe('AudioEngineAdapter._rampGainDb', () => {
  it('clamps to the shared axis and ramps rather than stepping the value', () => {
    const adapter = Object.create(AudioEngineAdapter.prototype);
    const rampTo = vi.fn();
    const target = { gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime: rampTo } };

    adapter._rampGainDb(target, 999);
    adapter._rampGainDb(target, -999);

    expect(rampTo).toHaveBeenCalledTimes(2);
    const [loud] = rampTo.mock.calls[0];
    const [quiet] = rampTo.mock.calls[1];
    expect(loud).toBeCloseTo(10 ** (6 / 20), 4); // +6 dB ceiling
    // The floor is a MUTE, not -60 dB of residual signal.
    expect(quiet).toBe(0);
  });

  it('mutes at the floor but not just above it', () => {
    const adapter = Object.create(AudioEngineAdapter.prototype);
    const rampTo = vi.fn();
    const target = { gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime: rampTo } };

    adapter._rampGainDb(target, -60);
    adapter._rampGainDb(target, -59.9);

    expect(rampTo.mock.calls[0][0]).toBe(0);
    expect(rampTo.mock.calls[1][0]).toBeGreaterThan(0);
  });

  it('does nothing when the stage does not exist yet', () => {
    const adapter = Object.create(AudioEngineAdapter.prototype);
    expect(() => adapter._rampGainDb(null, 0)).not.toThrow();
  });
});
