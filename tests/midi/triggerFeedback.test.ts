// @vitest-environment jsdom
/**
 * A momentary TRIGGER (kick) binding must never produce outbound MIDI feedback.
 *
 * A kick is an action (×0.5 / ×2), not a sustained value: there is nothing to echo back to a
 * motorized fader or LED ring. Two halves are pinned here:
 *  1. a kick's binding records are tagged `kind:'trigger'` (sourced from the scoped
 *     descriptor's `componentType:'kick'`), and
 *  2. `MidiFeedbackBridge` skips any `kind:'trigger'` mapping — even when it shares a parameterId
 *     with a real value binding — while still emitting feedback for the value binding.
 */
import { describe, it, expect, vi } from 'vitest';
import { descriptorOf } from '../../src/input/midi/engine/targets';
import { MidiFeedbackBridge } from '../../src/input/midi/engine/feedback';
import { projectTarget } from '../../src/input/midi/engine/store';
import { buildLayeredKey } from '../../src/input/midi/uiComponents';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

function makeEl(id: string) {
  const el = document.createElement('div');
  el.id = id;
  return el;
}

const CTX = { stackId: 'deck-i', dimensionId: 'EW::I' };

describe('kick bindings are tagged kind:trigger (D2)', () => {
  const kick = () =>
    descriptorOf({ id: 'pm-x.frequency-multiplier-low', element: makeEl('pm-x.frequency-multiplier-low'), componentId: 'x.frequency-multiplier-low', componentType: 'kick', scope: 'DIMENSION', axis: null });

  it('derives kind:trigger from componentType:kick on the descriptor', () => {
    expect(kick()).toMatchObject({ kind: 'trigger', componentType: 'kick', supportsLayers: true });
  });

  it('carries kind:trigger onto the binding records the store projects', () => {
    const saved = new Map([[buildLayeredKey('x.frequency-multiplier-low', 'deck-i', 'EW::I'), { channel: 0, cc: 20 }]]);
    const { records } = projectTarget('pm-x.frequency-multiplier-low', kick(), CTX, saved);
    // parameterId for a kick falls back to its componentKey (no axis).
    expect(records.map((record) => [record.parameterId, record.kind])).toEqual([['x.frequency-multiplier-low', 'trigger']]);
  });

  it('leaves a value (knob) binding untagged', () => {
    const knob = descriptorOf({ id: 'pm-x.knob', element: makeEl('pm-x.knob'), componentId: 'x.knob', componentType: 'knob', axis: 'x', min: -180, max: 180 });
    const { records } = projectTarget('pm-x.knob', knob, CTX, new Map([[buildLayeredKey('x.knob', 'deck-i', 'EW::I'), { channel: 0, cc: 10 }]]));
    expect(records.map((record) => [record.parameterId, record.kind])).toEqual([['x', null]]);
  });
});

describe('MidiFeedbackBridge skips trigger bindings (D2)', () => {
  function makeBridge(mappings: Loose) {
    const send = vi.fn();
    const parameterManager = {
      // a real value param so the value mapping can be normalized
      parameters: new Map([['x', { min: -180, max: 180 }]]),
      getActiveDimension: () => 'EW::I',
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
    };
    const bridge = new MidiFeedbackBridge({
      parameterManager,
      mappingsFor: (parameterId) => mappings.filter((mapping: Loose) => mapping.parameterId === parameterId),
      connectionManager: { send },
      shouldEmit: () => true,
    });
    return { bridge, send };
  }

  it('emits feedback for a value mapping but NOT for a trigger sharing the parameterId', () => {
    // Worst case: a trigger and a value mapping under the SAME parameterId 'x'. The guard must
    // skip only the trigger. (Production kicks key off their componentId, never a PM param — this
    // is the defensive case where a future trigger collides with a real param.)
    const { bridge, send } = makeBridge([
      { parameterId: 'x', scopedKey: 'layered:x.knob|deck-i|EW::I', channel: 0, cc: 10, dimensionId: 'EW::I', kind: null },
      { parameterId: 'x', scopedKey: 'layered:x.frequency-multiplier-low|deck-i|EW::I', channel: 0, cc: 20, dimensionId: 'EW::I', kind: 'trigger' },
    ]);
    bridge._handleParameterUpdate('x', 0);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].messages).toEqual([[0xb0, 10, 64]]);
  });

  it('emits nothing when the only mapping is a trigger', () => {
    const { bridge, send } = makeBridge([
      { parameterId: 'x', scopedKey: 'layered:x.frequency-multiplier-low|deck-i|EW::I', channel: 0, cc: 20, dimensionId: 'EW::I', kind: 'trigger' },
    ]);
    bridge._handleParameterUpdate('x', 0);
    expect(send).not.toHaveBeenCalled();
  });
});
