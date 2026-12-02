// @vitest-environment jsdom
/**
 * Sensors panel — the external (phone-as-sensor) path on a device with no motion sensors of its own.
 *
 * The regression this guards: sensor AVAILABILITY used to be a mutable module-level flag that the
 * panel's own exit rewrote to mean "an axis is live right now". Leaving the panel without a live axis
 * therefore switched external sensors off — permanently, and for every orbiter on the page, since all
 * of them share that one module. The second visit to the panel then reported "no sensors available"
 * and never offered the phone-pairing dialog. Capability is a constant; only liveness is state.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const toasts: { message: string; kind: string }[] = [];
const generateConnectionModal = vi.fn();

vi.mock('../../src/core/AppNotifications', () => ({
  default: { showToast: (message: string, kind: string) => toasts.push({ message, kind }) },
}));
vi.mock('../../src/i18n/index', () => ({ getT: () => (key: string) => key }));
vi.mock('../../src/input/midi/MIDIController', () => ({ MIDIControllerInstance: null }));
const webRtc = { initialize: async () => {}, generateConnectionModal, hasPairedThisSession: false };
vi.mock('../../src/api/WebRTCManager', () => ({
  WebRTCManager: { getInstance: () => webRtc },
}));
vi.mock('../../src/input/SensorsController', () => ({
  SensorController: {
    isSupported: () => false,
    getInstance: () => ({ setExternalSensorData: vi.fn(), isSensorActive: false, activeAxes: {} }),
  },
}));

/** A desktop UA: no motion sensors of its own, so it hosts a paired phone's. */
function asDesktop() {
  Object.defineProperty(navigator, 'userAgent', {
    value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
    configurable: true,
  });
}

type PanelManagerModule = typeof import('../../src/core/PanelManager');
type Panels = InstanceType<PanelManagerModule['PanelManager']>;

let PanelManager: PanelManagerModule['PanelManager'];
let PANEL_IDS: PanelManagerModule['PANEL_IDS'];

beforeEach(async () => {
  toasts.length = 0;
  generateConnectionModal.mockClear();
  webRtc.hasPairedThisSession = false;
  asDesktop();
  vi.resetModules();
  ({ PanelManager, PANEL_IDS } = await import('../../src/core/PanelManager'));
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Enter the sensors panel and let its async onEnter settle. */
async function openSensors(pm: Panels): Promise<void> {
  pm.activatePanel(PANEL_IDS.SENSORS);
  await Promise.resolve();
  await Promise.resolve();
}

describe('Sensors panel — external pairing stays available on a desktop', () => {
  it('takes the external path on the FIRST open, with no "no sensors" warning', async () => {
    const pm = new PanelManager({ eventBus: new EventTarget() });
    pm.parameterManager = {} as Panels['parameterManager'];

    await openSensors(pm);

    expect(toasts.map((t) => t.message)).not.toContain('notifications.noSensorsAvailable');
  });

  it('still takes it after leaving and re-entering the panel', async () => {
    const pm = new PanelManager({ eventBus: new EventTarget() });
    pm.parameterManager = {} as Panels['parameterManager'];

    await openSensors(pm);
    pm.activatePanel(PANEL_IDS.JAMMING); // the exit that used to disable sensors for good
    toasts.length = 0;

    await openSensors(pm);

    expect(toasts.map((t) => t.message)).not.toContain('notifications.noSensorsAvailable');
  });

  it('does not let ONE orbiter’s panel exit disable sensors for another orbiter', async () => {
    const busy = new PanelManager({ eventBus: new EventTarget() });
    const other = new PanelManager({ eventBus: new EventTarget() });
    busy.parameterManager = {} as Panels['parameterManager'];
    other.parameterManager = {} as Panels['parameterManager'];

    // One voice opens and leaves the sensors panel…
    await openSensors(busy);
    busy.activatePanel(PANEL_IDS.JAMMING);
    toasts.length = 0;

    // …a different voice must still be able to pair.
    await openSensors(other);

    expect(toasts.map((t) => t.message)).not.toContain('notifications.noSensorsAvailable');
  });

  it('offers the first-time QR while no device has ever paired — that ask IS the request to pair', async () => {
    const pm = new PanelManager({ eventBus: new EventTarget() });
    pm.parameterManager = {} as Panels['parameterManager'];

    await openSensors(pm);

    expect(generateConnectionModal).toHaveBeenCalled();
  });

  it('goes quiet once a device has paired — the button is the way back in', async () => {
    const pm = new PanelManager({ eventBus: new EventTarget() });
    pm.parameterManager = {} as Panels['parameterManager'];
    webRtc.hasPairedThisSession = true; // a phone paired earlier this session, then dropped

    await openSensors(pm);
    pm.activatePanel(PANEL_IDS.JAMMING);
    await openSensors(pm);

    expect(generateConnectionModal).not.toHaveBeenCalled();
  });
});

describe('sensor capability is a constant, not rewritable state', () => {
  it('exposes no mutator for external-sensor availability', async () => {
    const constants = await import('../../src/config/Constants');
    expect(constants.EXTERNAL_SENSORS_USABLE).toBe(true); // desktop UA above
    expect((constants as Record<string, unknown>).setExternalSensorsUsable).toBeUndefined();
  });
});
