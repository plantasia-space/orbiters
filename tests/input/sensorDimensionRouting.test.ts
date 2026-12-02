// @vitest-environment jsdom
/**
 * Sensor axes are per DIMENSION, and the data must follow the switches.
 *
 * Each dimension keeps its own x/y/z switches in `sensorSwitches`. The regression this guards: routing
 * also consulted a flat, controller-wide "axis is live" flag alongside the per-dimension switches — a
 * second answer to the same question. Enable X in dimension 1, switch to dimension 2, and its X
 * toggle correctly read off while the phone's X motion drove it anyway. The device flag now describes
 * only the dimension you are on, and routing reads the switches.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  applyRemoteSensor,
  isSensorEnabledOn,
  pressSensor,
  resetSensorBridge,
  setRoomSensorPublishers,
  syncDeviceToSwitch,
} from '../../src/input/sensorSwitches';
import { makeSensorDecks } from './sensorDecks';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const VOICE = 'voice-1';

let SensorController: Loose;
let sensors: Loose;
let currentDimension: Loose;

/** Go to a dimension and press an axis on/off there, the way a toggle does. */
function setAxis(axis: Loose, on: boolean, dimensionId: string) {
  goToDimension(dimensionId);
  pressSensor(VOICE, axis, on);
}

/** Move to another dimension: the app fires `orbiters:dimension-changed`, which re-syncs the device. */
function goToDimension(dimensionId: string) {
  currentDimension = dimensionId;
  syncDeviceToSwitch(VOICE);
}

beforeEach(async () => {
  currentDimension = 'dim-1';
  ({ SensorController } = await import('../../src/input/SensorsController'));
  sensors = SensorController.getInstance({});
  // Scope is exercised elsewhere; pin it so this test is about routing only.
  sensors.getScopedContext = () => ({ dimensionId: currentDimension });
  sensors.activateSensors = () => {};
  sensors.stopListening = () => {};
  // It is a singleton and the module registry is shared across this file, so start every test from a
  // clean slate rather than letting one test's dimensions decide another's result.
  sensors.activeAxes = { x: false, y: false, z: false, distance: false };
  resetSensorBridge();
  // No room: the switches are this client's own. The seams name the deck the device is on and the
  // dimension it is playing, which is what the app's registry would answer.
  setRoomSensorPublishers({
    // The deck's switches live in its parameter manager.
    params: makeSensorDecks().params,
    focusedVoice: () => VOICE,
    dimensionOf: () => currentDimension,
    device: () => sensors,
  });
});

describe('an axis drives only the dimensions whose own switch is on', () => {
  it('does not follow you into a dimension where the axis is off', () => {
    setAxis('x', true, 'dim-1');
    expect(sensors.getActiveDimensionsForAxis('x')).toEqual(['dim-1']);

    goToDimension('dim-2');

    // The leak: dim-2's switch reads off, so the phone must not drive it.
    expect(sensors.getActiveDimensionsForAxis('x')).toEqual(['dim-1']);
    // …and the device flag now describes the dimension you are actually on.
    expect(sensors.activeAxes.x).toBe(false);
  });

  it('keeps driving every dimension that DID enable the axis', () => {
    setAxis('x', true, 'dim-1');
    goToDimension('dim-2');
    setAxis('x', true, 'dim-2');

    expect(sensors.getActiveDimensionsForAxis('x').sort()).toEqual(['dim-1', 'dim-2']);
  });

  it('keeps the axes independent of each other', () => {
    setAxis('x', true, 'dim-1');
    goToDimension('dim-2');
    setAxis('y', true, 'dim-2');

    expect(sensors.getActiveDimensionsForAxis('x')).toEqual(['dim-1']);
    expect(sensors.getActiveDimensionsForAxis('y')).toEqual(['dim-2']);
    expect(sensors.getActiveDimensionsForAxis('z')).toEqual([]);
  });

  it('restores a dimension’s own enables when you come back to it', () => {
    setAxis('x', true, 'dim-1');

    goToDimension('dim-2');
    expect(sensors.activeAxes.x).toBe(false);

    goToDimension('dim-1');
    expect(sensors.activeAxes.x).toBe(true);
    expect(sensors.getActiveDimensionsForAxis('x')).toEqual(['dim-1']);
  });

  it('leaves `distance` following the current dimension — it has no per-dimension switch', () => {
    // Unlike x/y/z, distance is not exposed per dimension, so the device flag is its only state.
    sensors.activeAxes.distance = true;

    expect(sensors.getActiveDimensionsForAxis('distance')).toEqual(['dim-1']);
    goToDimension('dim-2');
    expect(sensors.getActiveDimensionsForAxis('distance')).toEqual(['dim-2']);
  });

  it('turning the axis back off stops driving that dimension', () => {
    setAxis('x', true, 'dim-1');
    setAxis('x', false, 'dim-1');

    expect(sensors.getActiveDimensionsForAxis('x')).toEqual([]);
  });

  it('reports every dimension’s switches to the phone, keyed by dimension', () => {
    setAxis('x', true, 'dim-1');
    setAxis('z', true, 'dim-2');

    expect(sensors.getAllDimensionToggleStates()).toEqual({
      'dim-1': { sX: true, sY: false, sZ: false },
      'dim-2': { sX: false, sY: false, sZ: true },
    });
  });
});

describe('a Moon or Star dimension picked on this device', () => {
  beforeEach(() => {
    // The deck as edit mode registers it: the World's dimensions and the Moon's and Star's own.
    setRoomSensorPublishers({
      params: makeSensorDecks({ dims: ['dim-1', 'dim-2', 'moon:II'] }).params,
      focusedVoice: () => VOICE,
      dimensionOf: () => currentDimension,
      device: () => sensors,
    });
  });

  it('drives that dimension with its own tilt, its switch apart from the World’s', () => {
    pressSensor(VOICE, 'x', true, { dimensionId: 'moon:II' });

    expect(isSensorEnabledOn(VOICE, 'moon:II', 'x')).toBe(true);
    expect(isSensorEnabledOn(VOICE, 'dim-1', 'x')).toBe(false);
    expect(sensors.getActiveDimensionsForAxis('x')).toEqual(['moon:II']);
    expect(sensors.hasAnySensorAxisActive()).toBe(true);
  });

  it('keeps driving it when the World moves to another dimension', () => {
    pressSensor(VOICE, 'y', true, { dimensionId: 'moon:II' });
    goToDimension('dim-2');

    expect(sensors.getActiveDimensionsForAxis('y')).toEqual(['moon:II']);
    expect(sensors.hasAnySensorAxisActive()).toBe(true);
  });

  it('lets the device go when that switch goes off after the World moved', () => {
    pressSensor(VOICE, 'x', true, { dimensionId: 'moon:II' });
    sensors.isSensorActive = true; // listening (activateSensors is stubbed here)
    goToDimension('dim-2'); // the device's X flag now reads off: the World's dim-2 has no X
    let stopped = false;
    sensors.stopListening = () => { stopped = true; };

    pressSensor(VOICE, 'x', false, { dimensionId: 'moon:II' });

    // The leak: the flag already read off, so the press said nothing and the listeners stayed on.
    expect(stopped).toBe(true);
  });

  it('listens again when you come back to the deck, for a switch only the Moon has', () => {
    pressSensor(VOICE, 'x', true, { dimensionId: 'moon:II' });
    sensors.isSensorActive = false; // focus left the deck: the device stopped
    let started = false;
    sensors.activateSensors = () => { started = true; };

    syncDeviceToSwitch(VOICE); // focus is back

    // The World's dimension has X off, so the flag alone said "stay off" under a lit Moon switch.
    expect(started).toBe(true);
  });

  it('stops listening when a peer takes the only axis it drove', () => {
    setRoomSensorPublishers({
      params: makeSensorDecks({ dims: ['dim-1', 'dim-2', 'moon:II'] }).params,
      focusedVoice: () => VOICE,
      dimensionOf: () => currentDimension,
      device: () => sensors,
      selfId: () => 'me',
    });
    pressSensor(VOICE, 'x', true, { dimensionId: 'moon:II' });
    sensors.isSensorActive = true;
    let stopped = false;
    sensors.stopListening = () => { stopped = true; };

    applyRemoteSensor(VOICE, 'x', true, 'them', 'moon:II');

    // The device was asked to stop while this client's claim still stood, so it kept listening.
    expect(stopped).toBe(true);
  });
});
