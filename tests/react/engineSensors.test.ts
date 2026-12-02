// @vitest-environment jsdom
/**
 * The `sensors` EngineContext surface — a per-axis facade over the singleton
 * SensorController for the device-motion enable toggles. The enable is the deck's `x-sensor-enable`
 * parameter, but a press also settles WHOSE device drives the axis, so it goes through the switch
 * store and the surface rather than a bare `useParameter`. It re-reads on the controller's
 * `sensorToggleChanged` document event (+ dimension change), and resolves the controller through a
 * PROVIDER so a controller that comes up AFTER mount (PanelManager builds it lazily) still works.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ParameterManager } from '../../src/core/ParameterManager';
import { createEngineContext } from '../../src/ui/react/engine/createEngineContext';
import { lookupComponentMetadataByKey } from '../../src/input/midi/uiComponents';
import { UI_COMPONENT_SCOPES } from '../../src/input/midi/uiComponents';
import {
  applyRemoteSensor,
  attachSensorDevice,
  resetSensorBridge,
  setRoomSensorPublishers,
} from '../../src/input/sensorSwitches';
import { makeSensorDecks } from '../input/sensorDecks';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

function makeController() {
  const state: Record<string, boolean> = { x: false, y: false, z: false };
  return {
    isAxisEnabled: (axis: string) => Boolean(state[axis]),
    setAxisActive: vi.fn((axis: string, on: unknown) => {
      if (axis in state) state[axis] = Boolean(on);
    }),
    calibrateDevice: vi.fn(),
  };
}

let pm: Loose;
let controller: Loose;
let decks: Loose;

beforeEach(() => {
  pm = new ParameterManager();
  controller = makeController();
  // The switches are a module store and the controller attaches itself to it when built; the fake
  // one is attached by hand, and every test starts with nothing pressed.
  resetSensorBridge();
  decks = makeSensorDecks();
  setRoomSensorPublishers({ params: decks.params });
  attachSensorDevice(controller);
});

describe('sensors surface — per-axis facade over SensorController', () => {
  it('forwards enable + calibrate to the controller, per-axis', () => {
    const { sensors } = createEngineContext({ parameterManager: pm, sensorsProvider: () => controller });

    expect(sensors.available('x')).toBe(true);
    expect(sensors.available('distance')).toBe(false); // not a UI sensor axis here
    expect(sensors.isEnabled('x')).toBe(false);

    sensors.setEnabled('x', true);
    expect(controller.setAxisActive).toHaveBeenCalledWith('x', true);
    expect(sensors.isEnabled('x')).toBe(true);
    expect(sensors.isEnabled('y')).toBe(false); // per-axis isolation

    sensors.setEnabled('x', false);
    expect(controller.setAxisActive).toHaveBeenLastCalledWith('x', false);
    expect(sensors.isEnabled('x')).toBe(false);

    sensors.calibrate();
    expect(controller.calibrateDevice).toHaveBeenCalledTimes(1);
  });

  it('ignores a non-sensor axis without throwing', () => {
    const { sensors } = createEngineContext({ parameterManager: pm, sensorsProvider: () => controller });
    sensors.setEnabled('distance', true);
    expect(controller.setAxisActive).not.toHaveBeenCalled();
    expect(sensors.isEnabled('distance')).toBe(false);
  });

  it('is unavailable and safe with no controller (pre-init / tests)', () => {
    const { sensors } = createEngineContext({ parameterManager: pm, sensorsProvider: () => null });
    expect(sensors.available('x')).toBe(false);
    expect(sensors.isEnabled('x')).toBe(false);
    expect(() => sensors.setEnabled('x', true)).not.toThrow();
    expect(() => sensors.calibrate()).not.toThrow();
  });

  it('resolves the controller LAZILY so one that comes up after mount works', () => {
    let live: Loose = null;
    const { sensors } = createEngineContext({ parameterManager: pm, sensorsProvider: () => live });
    expect(sensors.available('x')).toBe(false); // not up yet
    live = controller; // PanelManager builds it later
    expect(sensors.available('x')).toBe(true);
    sensors.setEnabled('y', true);
    expect(controller.setAxisActive).toHaveBeenCalledWith('y', true);
  });
});

describe('sensors surface — subscribe re-read triggers', () => {
  it('fires on sensorToggleChanged and orbiters:dimension-changed, stops after unsubscribe', () => {
    const { sensors } = createEngineContext({ parameterManager: pm, sensorsProvider: () => controller });
    const listener = vi.fn();
    const unsubscribe = sensors.subscribe(listener);

    document.dispatchEvent(new CustomEvent('sensorToggleChanged', { detail: { axis: 'x' } }));
    document.dispatchEvent(new Event('orbiters:dimension-changed'));
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    document.dispatchEvent(new CustomEvent('sensorToggleChanged', { detail: { axis: 'x' } }));
    document.dispatchEvent(new Event('orbiters:dimension-changed'));
    expect(listener).toHaveBeenCalledTimes(2); // no more after unsubscribe
  });
});

describe('sensor-toggle componentId → legacy metadata (MIDI clear/inherit contract)', () => {
  // The React sensor toggle registers MIDI under `${axis}.sensor-toggle` (reusing the LFO output
  // toggle seam). Like the LFO hexagon, it MUST resolve so `_clearLegacyWidgetMappingsForComponent`
  // drops the stale WAC `toggleSensor${AXIS}` mapping and the layered learn inherits.
  it.each(['x', 'y', 'z'])('%s.sensor-toggle resolves to uiId toggleSensor%s (DIMENSION → layered)', (axis) => {
    const meta = lookupComponentMetadataByKey(`${axis}.sensor-toggle`);
    expect(meta).toBeTruthy();
    expect(meta!.id).toBe(`${axis}.sensor-toggle`);
    expect(meta!.uiIds).toEqual([`toggleSensor${axis.toUpperCase()}`]);
    expect(meta!.scope).toBe(UI_COMPONENT_SCOPES.DIMENSION);
  });
});

/**
 * In a ROOM the switch is not the controller's to answer for. Every deck has its own, every client
 * sees all of them, and a client that never opened the Sensors panel has no controller at all — yet
 * still has to see the other player's toggle lit and be able to press it off. So the surface reads
 * and writes THIS voice's switch through the room seam instead.
 */
describe('sensors surface — in a room the switch belongs to the deck', () => {
  // In a room: `selfId` is what makes it one, and the decks keep their switches.
  const room = (seams: Loose) => setRoomSensorPublishers({ selfId: () => 'me', params: decks.params, ...seams });

  it('reads this voice’s switch, not whatever the controller is pointed at', () => {
    room({ focusedVoice: () => 'other-deck', device: () => null });
    const { sensors } = createEngineContext({
      voiceId: 'my-deck', parameterManager: pm, sensorsProvider: () => controller,
    });

    applyRemoteSensor('my-deck', 'x', true);
    applyRemoteSensor('other-deck', 'y', true);

    expect(sensors.isEnabled('x')).toBe(true);
    expect(sensors.isEnabled('y')).toBe(false); // that is the other deck's switch
  });

  it('presses this voice’s switch rather than the focused deck’s', () => {
    const published = decks.presses;
    room({ focusedVoice: () => 'other-deck', device: () => null });
    const { sensors } = createEngineContext({
      voiceId: 'my-deck', parameterManager: pm, sensorsProvider: () => controller,
    });

    sensors.setEnabled('x', true);

    expect(published).toEqual([['my-deck', 'x', true]]);
    expect(controller.setAxisActive).not.toHaveBeenCalled(); // the device is on another deck
  });

  it('offers the toggle even with no controller, so a peer’s switch can be seen and switched off', () => {
    room({ focusedVoice: () => null, device: () => null });
    const { sensors } = createEngineContext({ voiceId: 'my-deck', parameterManager: pm });

    // Solo this is false — there is nothing to drive. In a room there is a switch to show.
    expect(sensors.available('x')).toBe(true);
    applyRemoteSensor('my-deck', 'x', true);
    expect(sensors.isEnabled('x')).toBe(true);
  });

  it('names the driver for this deck’s axis, and nobody solo', () => {
    const { sensors: solo } = createEngineContext({
      voiceId: 'my-deck', parameterManager: pm, sensorsProvider: () => controller,
    });
    // Solo there is only one answer and it is not worth drawing.
    expect(solo.driver('x')).toBeNull();

    room({ focusedVoice: () => null, device: () => null });
    const { sensors } = createEngineContext({
      voiceId: 'my-deck', parameterManager: pm, sensorsProvider: () => controller,
    });
    applyRemoteSensor('my-deck', 'x', true, 'peer-7');

    expect(sensors.driver('x')).toBe('peer-7');
    expect(sensors.driver('y')).toBeNull();
  });

  it('re-reads on a HANDOVER, where the switch itself does not move', () => {
    room({ focusedVoice: () => null, device: () => null });
    const { sensors } = createEngineContext({ voiceId: 'my-deck', parameterManager: pm });
    applyRemoteSensor('my-deck', 'x', true, 'peer-1');
    const listener = vi.fn();
    sensors.subscribe(listener);

    applyRemoteSensor('my-deck', 'x', true, 'peer-2'); // still on — only the hand changed

    // The toggle re-reads off this, and the answer it re-reads has to have moved.
    expect(listener).toHaveBeenCalled();
    expect(sensors.isEnabled('x')).toBe(true);
    expect(sensors.driver('x')).toBe('peer-2');
  });

  it('re-reads when this deck’s switch moves', () => {
    room({ focusedVoice: () => null, device: () => null });
    const { sensors } = createEngineContext({ voiceId: 'my-deck', parameterManager: pm });
    const listener = vi.fn();
    sensors.subscribe(listener);

    applyRemoteSensor('my-deck', 'z', true);

    expect(listener).toHaveBeenCalled();
  });
});
