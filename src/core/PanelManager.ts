/**
 * @file src/core/PanelManager.ts
 * @description Orchestrates panel activation logic for the main interaction modes (MIDI, Sensors, etc.)
 * and coordinates sensor/MIDI/webRTC side effects when panels change.
 *
 * De-singletonization: `PanelManager` is now a PER-VOICE instance, not a module
 * singleton. Each orbiter voice owns its own panel state (`currentPanel`) and broadcasts panel changes
 * on its OWN `eventBus` (the per-voice EventTarget), so opening a panel in one tile does not move every
 * other tile. Single-orbiter constructs exactly ONE instance whose `eventBus` defaults to `window` and
 * whose `root` defaults to `document`, so its behaviour is byte-identical to the old singleton.
 *
 * Single-focus surfaces (MIDI) are the ACTIVE-VOICE tier: they read
 * `voiceRegistry.getActive().panelManager` and listen to `subscribeToAnyPanelChange` (a realm-level
 * notification fired by every instance) instead of importing a singleton.
 */
import { SensorController } from '../input/SensorsController';
import notifications from './AppNotifications';
import { MIDIControllerInstance } from '../input/midi/MIDIController';
import { INTERNAL_SENSORS_USABLE, EXTERNAL_SENSORS_USABLE, MIDI_SUPPORTED } from '../config/Constants';
import { WebRTCManager } from '../api/WebRTCManager';
import { getT } from '../i18n/index';
import { voiceRegistry } from '../voice/VoiceRegistry';
import { isApplyingRemotePanelMirror } from '../room/roomPanelBridge';
import type { ParameterManager } from './ParameterManager';

const PANEL_IDS = {
    JAMMING: 'JAMMING_PANEL',
    MIDI: 'MIDI_PANEL',
    SENSORS: 'SENSORS_PANEL',
    COSMIC_LFO: 'COSMIC_LFO_PANEL',
    PLAYBACK: 'PLAYBACK_PANEL'
} as const;

export type PanelId = (typeof PANEL_IDS)[keyof typeof PANEL_IDS];

/** What a panel does when it opens and when it closes. */
interface PanelHandlers {
    onEnter?: () => void | Promise<void>;
    onExit?: () => void;
}

type PanelChangeCallback = (panelId: string) => void;

/** The panels as the rail lists them, top to bottom: the menu's order and the A S D F keys' (bottom up). */
const PANEL_RAIL_ORDER = Object.freeze([PANEL_IDS.SENSORS, PANEL_IDS.COSMIC_LFO, PANEL_IDS.PLAYBACK, PANEL_IDS.JAMMING]);

const PANEL_CHANGE_EVENT = 'orbiters:panel-change';

const PANEL_LABEL_KEYS: Record<string, string> = {
    [PANEL_IDS.JAMMING]: 'panels.jamming',
    [PANEL_IDS.MIDI]: 'panels.midi',
    [PANEL_IDS.SENSORS]: 'panels.sensors',
    [PANEL_IDS.COSMIC_LFO]: 'panels.cosmicLfo',
    [PANEL_IDS.PLAYBACK]: 'panels.playback'
};

let t = getT();

function getPanelLabel(panelId: string): string {
    const key = PANEL_LABEL_KEYS[panelId];
    if (!key) {
        return panelId?.toLowerCase?.().replace('_', ' ') || '';
    }
    return t(key);
}

/**
 * Realm-level "a panel changed somewhere" notification, for single-focus surfaces (MIDI) that need to
 * refresh on the FOCUSED voice's panel changes without owning a per-voice subscription. This is the
 * active-voice tier — NOT panel state (which is per-voice on each instance below).
 */
const anyPanelChangeObservers = new Set<PanelChangeCallback>();
export function subscribeToAnyPanelChange(cb: PanelChangeCallback): () => void {
    if (typeof cb !== 'function') return () => {};
    anyPanelChangeObservers.add(cb);
    return () => anyPanelChangeObservers.delete(cb);
}
function notifyAnyPanelChange(panelId: string): void {
    anyPanelChangeObservers.forEach((cb) => {
        try { cb(panelId); } catch (error) { console.error('[PanelManager] any-panel-change observer error:', error); }
    });
}

/** The panel manager of the focused voice (active-voice tier), or null. */
function activePanelManager(): PanelManager | null {
    return voiceRegistry.getActive()?.panelManager ?? null;
}

/**
 * Handles registering panels, switching between them, and notifying subscribers when this voice's
 * active UI mode changes. One instance PER VOICE.
 */
class PanelManager {
    voiceId: string | null;
    currentPanel: string | null;
    subscribers: PanelChangeCallback[];
    panels: Record<string, PanelHandlers>;
    sensorControllerInstance: ReturnType<typeof SensorController.getInstance> | null;
    parameterManager: ParameterManager | null;
    eventBus: EventTarget | Window | null;
    root: Document | HTMLElement | null;

    /**
     * @param opts.eventBus where panel-change is dispatched (per-voice EventTarget
     *   for a multi tile; defaults to `window` → single-orbiter byte-identical).
     * @param opts.root DOM scope for this voice's chrome (defaults to `document`).
     * @param opts.voiceId the realm-registry id of this voice, so its CameraController can gate
     *   pointer input on focus. null/undefined = single-orbiter (always the active voice).
     */
    constructor({ eventBus, root, voiceId }: { eventBus?: EventTarget | Window | null; root?: Document | HTMLElement | null; voiceId?: string | null } = {}) {
        this.voiceId = voiceId ?? null;
        this.currentPanel = null;
        this.subscribers = [];
        this.panels = {};
        this.sensorControllerInstance = null;
        // Set by Interaction.ts (the Sensors panel reads it to build its SensorController).
        this.parameterManager = null;
        this.eventBus = eventBus ?? (typeof window !== 'undefined' ? window : null);
        this.root = root ?? (typeof document !== 'undefined' ? document : null);
        registerDefaultPanels(this);
    }

    registerPanel(id: string, { onEnter, onExit }: PanelHandlers): void {
        this.panels[id] = { onEnter, onExit };
    }

    activatePanel(newPanel: string): void {
        if (this.currentPanel === newPanel) {
            return;
        }

        const oldPanel = this.currentPanel;
        const exiting = oldPanel === null ? undefined : this.panels[oldPanel];
        if (exiting?.onExit) {
            try {
                exiting.onExit();
            } catch (error) {
                console.error(`[PanelManager] Error exiting panel "${oldPanel}":`, error);
            }
        }

        this.currentPanel = newPanel;

        const titleElement = document.querySelector('.responsive-title');
        if (titleElement) {
            titleElement.textContent = getPanelLabel(newPanel);
        }

        const entering = this.panels[newPanel];
        if (entering?.onEnter) {
            try {
                entering.onEnter();
            } catch (error) {
                console.error(`[PanelManager] Error entering panel "${newPanel}":`, error);
            }
        } else {
            console.warn(`[PanelManager] No onEnter handler for panel: ${newPanel}`);
        }

        this.subscribers.forEach((cb) => {
            try {
                cb(newPanel);
            } catch (error) {
                console.error('[PanelManager] Subscriber error:', error);
            }
        });

        // Per-voice: React's `panels` facade subscribes to THIS voice's eventBus (window for single-orbiter).
        if (this.eventBus?.dispatchEvent) {
            this.eventBus.dispatchEvent(new CustomEvent(PANEL_CHANGE_EVENT, {
                detail: { panelId: newPanel, previousPanel: oldPanel }
            }));
        }
        // Active-voice surfaces (MIDI) refresh on any voice's panel change.
        notifyAnyPanelChange(newPanel);
    }

    subscribe(callback: PanelChangeCallback): void {
        this.subscribers.push(callback);
    }

    getActivePanel(): string | null {
        return this.currentPanel;
    }
}

/**
 * Register the standard panels onto a PanelManager instance. Called from the constructor so every
 * per-voice instance carries the same handler set (the handlers close over `pm`, not a singleton).
 */
function registerDefaultPanels(pm: PanelManager): void {
    pm.registerPanel(PANEL_IDS.JAMMING, {
        // Nothing to set up: the screen drives the camera in every panel (CameraController).
        onEnter: () => {}
    });

    pm.registerPanel(PANEL_IDS.MIDI, {
        onEnter: async () => {
            // A room mirror lands the deck on this panel for everyone — but MIDI ACCESS (a browser
            // permission prompt on some browsers) belongs to a local gesture only. The mirror shows
            // where the deck is; each viewer activates their own MIDI when THEY press for it.
            if (isApplyingRemotePanelMirror()) return;
            try {
                if (MIDI_SUPPORTED && MIDIControllerInstance) {
                    if (!MIDIControllerInstance.isMIDIActivated) {
                        await MIDIControllerInstance.activateMIDI();
                    }
                    await MIDIControllerInstance.loadPersistedMappings();
                } else {
                    const tt = getT();
                    notifications.showToast(tt('notifications.midiActivationError'), 'error');
                }
            } catch (error) {
                console.error('[PanelManager] Error entering MIDI panel:', error);
                const tt = getT();
                notifications.showToast(tt('notifications.midiActivationError'), 'error');
            }
        },
        onExit: () => {}
    });

    pm.registerPanel(PANEL_IDS.SENSORS, {
        onEnter: async () => {
            // A room mirror shows WHERE the deck is — it must never start THIS device's sensor
            // acquisition. The iOS motion-permission prompt and the phone-pairing dialog open only
            // from a local gesture; a viewer who wants their own sensors presses for them here.
            // (The latch is only valid synchronously, so it is read before any await.)
            if (isApplyingRemotePanelMirror()) return;

            if (!pm.parameterManager) {
                const tt = getT();
                notifications.showToast(tt('notifications.sensorsUnavailable'), 'error');
                return;
            }

            try {
                const sensorController = SensorController.getInstance(pm.parameterManager);
                const webRTCManager = WebRTCManager.getInstance((data: Parameters<typeof sensorController.setExternalSensorData>[0]) => {
                    sensorController.setExternalSensorData(data);
                });

                if (INTERNAL_SENSORS_USABLE && SensorController.isSupported()) {
                    const permissionGranted = await sensorController.requestPermission();
                    if (permissionGranted) {
                        await sensorController.activateSensors();
                        sensorController.switchSensorSource(false);
                    } else {
                        const tt = getT();
                        notifications.showToast(tt('notifications.sensorPermissionDenied'), 'error');
                    }
                } else if (EXTERNAL_SENSORS_USABLE) {
                    try {
                        await webRTCManager.initialize();
                        // Asking for sensors with no phone yet paired IS the request to pair, and there
                        // is no device button to press yet — so offer the QR. Once a device has paired
                        // this session the panel stays quiet: the button is there, and a dialog that
                        // opens itself over a playing instrument forces you to stop to dismiss it.
                        if (!webRTCManager.hasPairedThisSession) {
                            webRTCManager.generateConnectionModal(true);
                        }
                        // Only claim sensors are live when a device actually IS live. Announcing
                        // success on every visit told a user whose phone had just dropped that
                        // everything was fine, while nothing drove the axes.
                        if (webRTCManager.isConnected) {
                            const tt = getT();
                            notifications.showToast(tt('notifications.externalSensorsActivated'), 'success');
                        }
                    } catch (error) {
                        console.error('[PanelManager] Failed to initialize WebRTCManager.', error);
                        const tt = getT();
                        notifications.showToast(tt('notifications.externalSensorsFailed'), 'error');
                    }
                } else {
                    const tt = getT();
                    notifications.showToast(tt('notifications.noSensorsAvailable'), 'warning');
                }

                pm.sensorControllerInstance = sensorController;
            } catch (error) {
                console.error('[PanelManager] Error during sensor activation:', error);
                const tt = getT();
                notifications.showToast(tt('notifications.sensorsUnavailable'), 'error');
            }
        },
        onExit: () => {
            const sc = pm.sensorControllerInstance;
            const anyAxisActive =
                sc && (sc.isSensorActive || Object.values(sc.activeAxes || {}).some(Boolean));

            if (sc && !anyAxisActive) {
                try {
                   // sc.deactivateSensors();
                } catch (error) {
                    console.error('[PanelManager] Error deactivating sensors:', error);
                }
                pm.sensorControllerInstance = null;
            }

            // Leaving the panel says nothing about whether this device CAN host an external sensor,
            // so nothing about sensor availability is written here — it used to be, and that single
            // shared write is what killed pairing for every orbiter on the page.
        }
    });

    // The Cosmic LFO panel is a view: the voice's LFO bank follows its parameters whichever panel is
    // open, and leaving the panel stops no LFO output.
    pm.registerPanel(PANEL_IDS.COSMIC_LFO, { onEnter: () => {} });

    pm.registerPanel(PANEL_IDS.PLAYBACK, {
        onEnter: () => {},
        onExit: () => {}
    });
}

if (typeof window !== 'undefined') {
    window.addEventListener('languageChanged', () => {
        t = getT();
        const activePanel = activePanelManager()?.getActivePanel?.();
        if (!activePanel) return;
        const titleElement = document.querySelector('.responsive-title');
        if (titleElement) {
            titleElement.textContent = getPanelLabel(activePanel);
        }
    });
}

/**
 * Initialize the default panel state for a voice's PanelManager. Takes the instance explicitly (no
 * singleton): activates the default panel for THIS voice. (`panelManager.parameterManager` is set
 * by the caller for the Sensors panel.)
 */
function initializePanels(panelManager: PanelManager, defaultPanel: string = PANEL_IDS.JAMMING): void {
    panelManager.activatePanel(defaultPanel);
}

export { PanelManager, PANEL_IDS, PANEL_RAIL_ORDER, initializePanels };

