// @vitest-environment jsdom
/**
 * The sensor toggle event must announce state that is already COMMITTED.
 *
 * Anything that re-reads an axis when it hears `sensorToggleChanged` needs the new value to be in
 * place by the time the event fires — the switch in `sensorSwitches` and the device flag behind it.
 * The local toggle path used to broadcast first and persist after, handing every listener the
 * previous state. What that broke: switching the last sensor axis off from outside the Sensors panel
 * left the sensor layer on screen — the hexagon flipped (its own toggle re-reads once the call
 * returns, by which point the store is written) while the layer above it re-read a stale `true`.
 *
 * The store is now the only announcer, and it announces last.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  isSensorEnabled,
  pressSensor,
  resetSensorBridge,
  setRoomSensorPublishers,
} from '../../src/input/sensorSwitches';
import { makeSensorDecks } from './sensorDecks';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const VOICE = 'voice-1';

let SensorController: Loose;
let sensors: Loose;
const listeners: Loose[] = [];

/** Listen for the toggle announcement, recording what the axis reported AT THAT MOMENT. */
function onToggleChange(handler: Loose) {
  const listener = (event: Loose) => handler(event);
  document.addEventListener('sensorToggleChanged', listener);
  listeners.push(listener);
}

/** Flip an axis the way the React toggle does: press the deck's switch. */
function pressAxis(axis: Loose, on: boolean) {
  pressSensor(VOICE, axis, on);
}

beforeEach(async () => {
  ({ SensorController } = await import('../../src/input/SensorsController'));
  sensors = SensorController.getInstance({});
  sensors.getScopedContext = () => ({ dimensionId: 'dim-1' });
  sensors.activateSensors = () => {};
  sensors.stopListening = () => {};
  sensors.activeAxes = { x: false, y: false, z: false, distance: false };
  resetSensorBridge();
  setRoomSensorPublishers({
    // The deck's switches live in its parameter manager.
    params: makeSensorDecks().params,
    focusedVoice: () => VOICE,
    dimensionOf: () => 'dim-1',
    device: () => sensors,
  });
});

afterEach(() => {
  listeners.splice(0).forEach((l) => document.removeEventListener('sensorToggleChanged', l));
});

describe('sensorToggleChanged fires after the state is written', () => {
  it('reports the axis as ON to a listener that re-reads on enable', () => {
    let seen: Loose = null;
    onToggleChange(() => { seen = sensors.isAxisEnabled('x'); });
    pressAxis('x', true);
    expect(seen).toBe(true);
  });

  it('reports the switch itself as ON at the event, not only the device', () => {
    let seen: Loose = null;
    onToggleChange(() => { seen = isSensorEnabled(VOICE, 'x'); });
    pressAxis('x', true);
    expect(seen).toBe(true);
  });

  it('reports the axis as OFF to a listener that re-reads on disable', () => {
    pressAxis('x', true);
    let seen: Loose = null;
    onToggleChange(() => { seen = sensors.isAxisEnabled('x'); });
    pressAxis('x', false);
    // The stale read: this was `true`, so a layer asking "is any axis still on?" never went away.
    expect(seen).toBe(false);
  });

  it('lets a listener see the LAST axis go off across all three', () => {
    ['x', 'y', 'z'].forEach((axis) => pressAxis(axis, true));
    const anyOn = () => ['x', 'y', 'z'].some((axis) => sensors.isAxisEnabled(axis));
    const seenWhileTurningOff: Loose[] = [];
    onToggleChange(() => { seenWhileTurningOff.push(anyOn()); });
    pressAxis('x', false);
    pressAxis('y', false);
    pressAxis('z', false);
    // Still on while two and then one remain; off the moment the last one goes.
    expect(seenWhileTurningOff).toEqual([true, true, false]);
  });

  it('carries the new value, the deck and the dimension in the event detail', () => {
    let detail: Loose = null;
    onToggleChange((event: Loose) => { detail = event.detail; });
    pressAxis('y', true);
    expect(detail.axis).toBe('y');
    expect(detail.key).toBe('sY');
    expect(detail.value).toBe(true);
    expect(detail.voiceId).toBe(VOICE);
    expect(detail.dimension).toBe('dim-1');
  });
});
