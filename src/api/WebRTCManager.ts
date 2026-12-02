/**
 * @file src/api/WebRTCManager.ts
 * @description Orchestrates WebSocket signalling, WebRTC peer connections, and the
 * bridge that streams external sensor data into the Orbiters engine/UI.
 */

import { UNIQUE_ID, isMobileDevice } from '../config/Constants';
import notifications from '../core/AppNotifications';
import { SensorController } from '../input/SensorsController'; // Import the class
import { getT } from '../i18n/index';
import { voiceRegistry } from '../voice/VoiceRegistry';
import { WORLD_DIMENSION_KEYS } from '../rack/constants';
import { drivenControls } from '../audio/modules/drivenControls';
import { BUS_BODIES, BUS_DIMENSION_IDS, busDimensionId, isBusDimensionId, parseBusDimensionId } from '../audio/mainBus';
import {
    getCameraAxes,
    getCameraFocus,
    requestCameraAxes,
    setCameraAxes,
    setCameraFocus,
    subscribeCameraAxes,
    subscribeCameraFocus,
} from '../world/cameraFocus';
import { LocalSensorRegistry } from '../sensors/LocalSensorRegistry';
import { LocalSensorBridge } from '../sensors/LocalSensorBridge';

const LOCAL_SENSOR_HEARTBEAT_MS = 1000;

/** A message on the phone's DataChannel or the signalling socket, read field by field. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- wire messages from the phone; each field is checked before use
type WireMessage = Record<string, any>;

/** A sensor source another tab of this browser shares, as the local registry lists it. */
type LocalSensorSource = WireMessage;

/** Who hears the sensor frames the phone sends. */
type SensorDataHandler = (data: { alpha: number; beta: number; gamma: number }) => void;

/** The phone deck's modules, as far as the phone's axis list reads them. */
interface PhoneDeckModules {
    getAxes: () => Record<string, unknown>;
    bodyDimensions?: () => Partial<Record<string, string[]>> | null;
    subscribe?: (listener: () => void) => () => void;
}

/** The page globals the connect endpoints may be named through, for builds without Vite's env. */
type ConnectGlobals = Partial<Record<'VITE_CONNECT_URL' | 'VITE_WS_CONNECT' | 'ORBITER_APP_URL', string>>;


// `qrcode` (~15-20 kB gzip) is only needed for the sensor-pairing QR. Import it on demand and cache
// the module promise so it stays out of the eager main bundle.
let _qrcodeModulePromise: Promise<typeof import('qrcode').default> | null = null;
function loadQRCode() {
    _qrcodeModulePromise ??= import('qrcode')
        .then((mod) => mod.default ?? mod)
        .catch((err) => {
            // Don't cache a failed chunk fetch (offline blip / stale hashed chunk during a rollout) —
            // clear it so the next pairing attempt retries, matching the old always-present static import.
            _qrcodeModulePromise = null;
            throw err;
        });
    return _qrcodeModulePromise;
}

function createLocalSourceId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `lss-${crypto.randomUUID()}`;
    }
    return `lss-${Math.random().toString(36).slice(2, 11)}`;
}

// The mobile sensor client offers up to four orbiter slots. Slot ↔ orbiter follows the DESKTOP
// stage order (`voiceRegistry.getSlotOrder()`) so slot B on the phone is the orbiter labelled B on the
// desktop; only when the layout is not slotted (e.g. `?multi` grid) does it fall back to registration
// order (`voiceRegistry.all()`). The phone echoes voice ids on select, so the mapping is id-exact.
const ORBITER_SLOT_LETTERS = ['A', 'B', 'C', 'D'];

/**
 * Assign each live orbiter voice a UNIQUE A/B/C/D slot index. Voices present in the desktop
 * stage `order` take their stage index (so the phone's letters match the desktop's); the rest fill the
 * remaining free slots in registration order. Never drops a live voice — a momentarily stale/empty
 * `order` (e.g. mid-reconcile) just falls back to registration order, so the picker never vanishes.
 * @param voiceIds live registered voice ids, registration order
 * @param order stage index → voiceId (may be stale/partial/null)
 * @returns one entry per voice (capped at 4), unique slotIndex
 */
export function assignOrbiterSlots(voiceIds: string[], order: Array<string | null> | null | undefined): Array<{ id: string; slotIndex: number; }> {
    const ids = (Array.isArray(voiceIds) ? voiceIds : []).slice(0, ORBITER_SLOT_LETTERS.length);
    const orderable = Array.isArray(order) && order.length > 0;
    const slotIndex = new Array(ids.length).fill(null);
    const used = new Set();
    if (orderable) {
        ids.forEach((id, listIndex) => {
            const stageIndex = order.indexOf(id);
            if (stageIndex >= 0 && stageIndex < ORBITER_SLOT_LETTERS.length && !used.has(stageIndex)) {
                slotIndex[listIndex] = stageIndex;
                used.add(stageIndex);
            }
        });
    }
    let nextFree = 0;
    ids.forEach((_id, listIndex) => {
        if (slotIndex[listIndex] != null) return;
        while (used.has(nextFree)) nextFree += 1;
        slotIndex[listIndex] = nextFree;
        used.add(nextFree);
    });
    return ids.map((id, listIndex) => ({ id, slotIndex: slotIndex[listIndex] }));
}

/**
 * Resolve the Connect service endpoints (pairing base URL + signaling WebSocket) for the CURRENT
 * environment. Standalone (Vite) inlines `VITE_CONNECT_URL` / `VITE_WS_CONNECT` at build. But the feed
 * realm imports this engine into root's WEBPACK build, which does NOT process `import.meta.env` — there it
 * would silently fall back to the prod default, so a DEV feed paired a phone against the PROD mobile
 * client. Mirroring `Constants.ROOT_BASE`: read the Vite env, else a host-injected `window.VITE_CONNECT_URL`
 * global, else DERIVE dev-vs-prod from root's injected `window.ORBITER_APP_URL` (or the current host) so a
 * dev host targets `dev-connect`. Prod is the safe default (only a clear `dev` host marker flips it).
 */
export function resolveConnectEndpoints() {
    const fromEnv = (key: string): string | undefined => {
        try {
            return import.meta.env?.[key] || undefined;
        } catch (_error) {
            return undefined;
        }
    };
    const fromWindow = (key: keyof ConnectGlobals) => (typeof window !== 'undefined' ? (window as ConnectGlobals)[key] : undefined) || undefined;

    const baseUrl = fromEnv('VITE_CONNECT_URL') || fromWindow('VITE_CONNECT_URL');
    const wsUrl = fromEnv('VITE_WS_CONNECT') || fromWindow('VITE_WS_CONNECT');
    if (baseUrl && wsUrl) {
        return { baseUrl, wsUrl };
    }

    // Host-embedded with no injected connect URL → derive the environment from a reliably-present host.
    const hosts: string[] = [];
    if (typeof window !== 'undefined') {
        try {
            const appUrl = (window as ConnectGlobals).ORBITER_APP_URL;
            if (appUrl) hosts.push(new URL(appUrl).hostname);
        } catch (_error) { /* ORBITER_APP_URL not a parseable URL — skip */ }
        if (window.location?.hostname) hosts.push(window.location.hostname);
    }
    // `local.plantasia.space` is the ONLY supported local dev origin (WebRTC, auth callbacks and the
    // embed flow all expect that exact host), but it carries no `dev` label and is not `localhost` —
    // so a local FEED realm silently resolved the PRODUCTION relay while the standalone app, which
    // inlines the Vite env, used dev. Desktop and phone then sat on different relays and never paired.
    // Matching a `local` label keeps prod (`plantasia.space`, `www.plantasia.space`) untouched.
    const isDev = hosts.some(
        (host) =>
            /(^|[.-])dev([.-]|$)/.test(host) ||
            /(^|\.)local(\.|$)/.test(host) ||
            host.includes('localhost') ||
            host.includes('127.0.0.1'),
    );
    const sub = isDev ? 'dev-connect' : 'connect';
    return {
        baseUrl: baseUrl || `https://${sub}.plantasia.space/`,
        wsUrl: wsUrl || `wss://${sub}.plantasia.space/ws/`,
    };
}

/**
 * @class WebRTCManager
 * @description Handles WebSocket signaling, WebRTC connections, DataChannel communication, and external sensor integration.
 */
export class WebRTCManager {
    // Private static instance variable
    static #instance: WebRTCManager | null = null;
    static #noopInstance: WebRTCManager | null = null;

    // Backing field for the `isConnected` accessor. Initialised here (before the constructor body)
    // so the constructor's `this.isConnected = false` is a same-value no-op and does NOT dispatch a
    // spurious `orbiters:connection-changed` at construction time.
    _connectedState = false;
    _bodySyncUnsubs: (() => void)[];
    _phoneBodyPick: { body: string; dimension: string | null; at: number } | null;
    _bodySyncScheduled: boolean;
    _seenBodies: unknown;
    _seenAxes: unknown;
    _axesModules: PhoneDeckModules | null;
    _axesUnsub: (() => void) | null;
    _orbitersSyncUnsubs: (() => void)[];
    _orbitersListSyncScheduled: boolean;
    _phoneTargetIds: string[];
    isDisconnectionModalVisible: boolean;
    disableAutomaticSignalingReconnect: boolean;
    suppressNextWsCloseHandling: boolean;
    localSharedSourceMeta: LocalSensorSource | null;
    localRegistryUnsubscribe: (() => void) | null;
    localSharedControlUnsubscribe: (() => void) | null;
    localSharedUnsubscribe: (() => void) | null;
    localSensorHeartbeatId: ReturnType<typeof setInterval> | null;
    localSensorBridge: LocalSensorBridge | null;
    localSensorRegistry: LocalSensorRegistry | null;
    localOwnerInstanceId: string | null;
    localSourceId: string | null;
    localSensorMode: string;
    hasPairedThisSession: boolean;
    disconnectedMode: boolean;
    modalGenerated: boolean;
    onSensorData: SensorDataHandler;
    clientId: string | null;
    targetClientId: string | null;
    dataChannel: RTCDataChannel | null;
    peerConnection: RTCPeerConnection | null;
    ws: WebSocket | null;

    /**
     * Returns the singleton instance of WebRTCManager.
     * @param onSensorData - Callback function to handle incoming sensor data.
     * @returns The singleton instance.
     */
    static getInstance(onSensorData: SensorDataHandler): WebRTCManager {
        if (isMobileDevice()) {
            if (!WebRTCManager.#noopInstance) {
                WebRTCManager.#noopInstance = {
                    initialize: async () => {},
                    generateConnectionModal: () => {},
                    generateDisconnectionModal: () => {},
                    cleanupConnection: () => {},
                    sendDimensionsList: () => {},
                    sendDimensionActive: () => {},
                    sendFullToggleState: () => {},
                    sendToggleSnapshotForDimension: () => {},
                } as unknown as WebRTCManager;
            }
            return WebRTCManager.#noopInstance!;
        }

        if (!WebRTCManager.#instance) {
            WebRTCManager.#instance = new WebRTCManager(onSensorData);
        }
        return WebRTCManager.#instance!;
    }

    /**
     * Returns the existing desktop instance without creating one (null before init, or on mobile
     * where getInstance returns the noop). The React `connection` surface reads it — it
     * must NOT create the manager, which needs an `onSensorData` callback PanelManager owns.
     */
    static getExistingInstance(): WebRTCManager | null {
        return WebRTCManager.#instance;
    }

    /**
     * Live-connection state. Backed by an accessor so EVERY transition (data-channel open/close,
     * cleanup, ICE failure) dispatches `orbiters:connection-changed` — the React `connection`
     * surface keys on it. This event IS the connection-status signal: the old legacy
     * connect-button DOM (since removed) refreshed itself imperatively and left a React mirror
     * with nothing to observe.
     */
    get isConnected() {
        return this._connectedState ?? false;
    }

    set isConnected(value) {
        const next = Boolean(value);
        if (this._connectedState === next) return;
        this._connectedState = next;
        if (typeof document !== 'undefined') {
            document.dispatchEvent(
                new CustomEvent('orbiters:connection-changed', { detail: { connected: next } }),
            );
        }
    }

    /**
     * Private constructor to prevent direct instantiation.
     * @param onSensorData - Callback function to handle incoming sensor data.
     */
    constructor(onSensorData: SensorDataHandler) {
        if (WebRTCManager.#instance) {
            throw new Error('Use WebRTCManager.getInstance() to get the singleton instance.');
        }

        // Basic properties
        this.ws = null;                // WebSocket instance
        this.peerConnection = null;    // Peer-to-peer RTCPeerConnection
        this.dataChannel = null;       // DataChannel for communication
        this.targetClientId = null;    // Mobile clientId to target for signaling
        this.clientId = null;          // This desktop's own clientId
        this.isConnected = false;      // Tracks if we have a live connection

        // We have removed the custom ping/pong to rely on ICE + DataChannel detection
        // So we do not keep pingInterval or pingTimeout for the disconnection logic

        // onSensorData callback if needed
        this.onSensorData = onSensorData;

        // Tracks if the standard “Connect External Sensor” modal has been shown once
        this.modalGenerated = false;

        // Possibly track if we have explicitly disconnected
        this.disconnectedMode = false;

        // Has a device paired at any point in THIS page session? Latches true on the first successful
        // pairing and never clears, because "you have a phone in this session" stays true after it
        // drops — that's what makes the drop a RECONNECT rather than a first connection. Drives the
        // header's device button (it only exists once there is a device to talk about) and stops the
        // sensors panel re-offering a first-time QR. Deliberately not derived from
        // `isConnected || disconnectedMode`: those two are written in that order on every disconnect,
        // so the connection-changed event fires in the instant when both are false. Not persisted —
        // a reload is a new session.
        this.hasPairedThisSession = false;

        this.handleSensorToggleEvent = this.handleSensorToggleEvent.bind(this);
        this.handleDimensionChanged = this.handleDimensionChanged.bind(this);

        this.localSensorMode = 'none';
        this.localSourceId = null;
        this.localOwnerInstanceId = null;
        this.localSensorRegistry = null;
        this.localSensorBridge = null;
        this.localSensorHeartbeatId = null;
        this.localSharedUnsubscribe = null;
        this.localSharedControlUnsubscribe = null;
        this.localRegistryUnsubscribe = null;
        this.localSharedSourceMeta = null;
        this.suppressNextWsCloseHandling = false;
        this.disableAutomaticSignalingReconnect = false;

        this.isDisconnectionModalVisible = false;

        this.registerToggleSync();
        this.registerDimensionSync();
        this.initializeLocalSensorSharing();
        this.initializeSignalingServer();

        // Keep the mobile client's A/B/C/D orbiter slots in sync as orbiters open/close or the
        // selection changes. Coalesced to ONE send per tick, so a multi-slot select (which fires several
        // registry notifications — setActive then addToSelection) publishes only the FINAL roster, not
        // intermediate states the phone would flicker through. No-ops when no DataChannel is open, so
        // subscribing here (before any connection) is safe. The phone maps its slot taps back via
        // `orbiters:select`.
        // the orbiters the PHONE drives, in the order it picked them. This is the phone's
        // own selection and it is deliberately NOT `voiceRegistry`'s: the screen's focus and
        // multi-focus answer "what am I editing with my hands", this answers "what is my phone
        // tilting". They used to be one set with two owners, so each end kept overwriting the other
        // and there was no way to hold a deck on screen while the phone drove a different one.
        //
        // Starts EMPTY, and a fresh pairing does not fill it: connecting must not start driving
        // anything the player did not ask for. Empty means the phone drives nothing — frames dropped,
        // and its sensor toggles reach no orbiter either.
        this._phoneTargetIds = [];
        this._orbitersListSyncScheduled = false;
        this._orbitersSyncUnsubs = [
            // Voices come and go (a card deal mints new ids); a target that unregistered has to leave
            // the phone's set, or the roster would keep reporting a slot nothing can drive.
            voiceRegistry.onVoicesChange?.(() => {
                this.prunePhoneTargets();
                this.scheduleOrbitersListSync();
                this.watchPhoneDeckAxes();
            }),
            voiceRegistry.onActiveChange?.(() => {
                this.scheduleOrbitersListSync();
                this.watchPhoneDeckAxes();
            }),
            voiceRegistry.onSelectionChange?.(() => {
                this.scheduleOrbitersListSync();
                this.watchPhoneDeckAxes();
            }),
        ].filter(Boolean);
        this._axesUnsub = null;
        this._axesModules = null;
        this._seenAxes = null;
        this._seenBodies = null;
        this.watchPhoneDeckAxes();

        // The phone follows the body its deck's camera is on, and the Moon or Star dimension picked
        // there, as it follows the World's dimension.
        this._bodySyncScheduled = false;
        this._phoneBodyPick = null;
        const onBody = (voiceId: string) => {
            if (voiceId === this.phoneScopeVoiceId()) this.scheduleBodyActiveSync();
        };
        this._bodySyncUnsubs = [subscribeCameraFocus(onBody), subscribeCameraAxes(onBody)];
    }

    /**
     * The sensor controller the phone's frames and toggles go through, made here when nothing has
     * made it yet. It used to come only from opening the Sensors panel, so a player who paired a
     * phone and never opened the panel had every frame and every toggle dropped.
     */
    phoneSensorController() {
        const existing = SensorController.getExistingInstance();
        if (existing) return existing;
        const parameterManager = voiceRegistry.getActive()?.parameterManager;
        if (!parameterManager) return null;
        try {
            return SensorController.getInstance(parameterManager);
        } catch (error) {
            console.error('[WebRTCManager] Could not make the sensor controller for the phone:', error);
            return null;
        }
    }

    /** The rack modules of the deck the phone describes (`phoneScopeVoiceId`), if it has a rack. */
    phoneDeckModules(): PhoneDeckModules | null {
        const id = this.phoneScopeVoiceId();
        return (id && voiceRegistry.get(id)?.rack?.modules) || null;
    }

    /**
     * Follow the phone deck's axes, so the phone hears when what they drive changes (the rack arriving
     * after pairing, a Studio edit). Its axes are one object until they change, so the many chain
     * notices between changes cost a comparison. Re-run whenever the deck may have changed.
     */
    watchPhoneDeckAxes() {
        const modules = this.phoneDeckModules();
        if (modules === this._axesModules) return;
        this._axesUnsub?.();
        this._axesModules = modules;
        this._seenAxes = modules?.getAxes?.() ?? null;
        this._seenBodies = modules?.bodyDimensions?.() ?? null;
        this._axesUnsub = modules?.subscribe?.(() => {
            // The Moon's and the Star's dimensions switched on, too: the phone offers only those.
            const axes = modules.getAxes();
            const bodies = modules.bodyDimensions?.() ?? null;
            if (axes === this._seenAxes && bodies === this._seenBodies) return;
            this._seenAxes = axes;
            this._seenBodies = bodies;
            if (this.isDataChannelOpen()) this.sendDimensionsList();
        }) ?? null;
    }

    /**
     * Per dimension of the phone's deck, the World's and the Moon's and Star's (`moon:I`), which axes
     * drive something (`drivenControls`): the phone shows only those axes' sensors there. A dimension
     * left out shows all three.
     */
    getMappedAxes() {
        const axes = this.phoneDeckModules()?.getAxes?.() ?? {};
        return Object.fromEntries([...WORLD_DIMENSION_KEYS, ...BUS_DIMENSION_IDS].flatMap((id) => {
            const driven = drivenControls(axes[id] as Parameters<typeof drivenControls>[0]);
            return driven ? [[id, driven.knobs]] : [];
        }));
    }

    /**
     * Maintained for backward compatibility with callers expecting an async initializer.
     * All necessary setup runs in the constructor, so this simply resolves immediately.
     */
    async initialize(): Promise<void> {
        return;
    }

    initializeLocalSensorSharing() {
        this.localSensorRegistry = new LocalSensorRegistry();
        this.localSensorRegistry.connect();
        this.localRegistryUnsubscribe = this.localSensorRegistry.onSourcesChanged((sources: LocalSensorSource[]) => {
            this.handleLocalSourcesChanged(sources);
        });

        this.localSensorBridge = new LocalSensorBridge({
            instanceId: this.localSensorRegistry.instanceId,
            sessionKey: this.localSensorRegistry.sessionKey,
        });
        this.localSensorBridge.connect();
    }

    handleLocalSourcesChanged(sources: LocalSensorSource[] = []) {
        if (this.localSensorMode !== 'shared-consumer' || !this.localSourceId) {
            return;
        }

        const matchingSource = sources.find((source) => source.sourceId === this.localSourceId) || null;
        const stillAvailable = Boolean(matchingSource);
        if (stillAvailable) {
            this.localSharedSourceMeta = matchingSource;
            return;
        }

        this._handleConnectionLost(getT()('notifications.mobileDeviceDisconnected'));
    }

    /**
     * Initializes the WebSocket to the signaling server & handles main events.
     */
    initializeSignalingServer() {
        const clientType = isMobileDevice() ? 'mobile' : 'desktop'; // Check device type

        if (isMobileDevice()) {
            // Mobile device detected. External connection is not needed.
            return; // Do nothing for mobile, no external sensor needed
        }

        const { wsUrl } = resolveConnectEndpoints();
        this.ws = new WebSocket(wsUrl);

        this.ws.onopen = () => {
            // Connected to WebSocket server.
            this.ws!.send(JSON.stringify({ type: 'register', clientType, uniqueId: UNIQUE_ID }));
        };

        this.ws.onmessage = (event) => {
            try {
                const message = JSON.parse(event.data);

                switch (message.type) {
                    case 'registered':
                        // Registering with the relay is plumbing, not a user intent — it must not put
                        // a dialog over the instrument. Pairing opens from the header's device button.
                        this.clientId = message.clientId;
                        break;

                    case 'mobileConnected':
                        this.targetClientId = message.clientId;
                        this.createAndSendOffer();
                        break;

                    case 'mobileDisconnected':
                        this._handleConnectionLost(getT()('notifications.mobileDeviceDisconnected'));
                        break;

                    case 'answer':
                        if (this.peerConnection) {
                            this.peerConnection.setRemoteDescription(
                                new RTCSessionDescription(message.answer)
                            ).then(() => {
                                // Remote description set successfully.
                            }).catch(err => {
                                console.error('[WebRTCManager] Error setting remote description:', err);
                            });
                        } else {
                            console.error('[WebRTCManager] PeerConnection not initialized.');
                        }
                        break;

                    case 'candidate':
                        if (this.peerConnection) {
                            this.peerConnection.addIceCandidate(
                                new RTCIceCandidate(message.candidate)
                            ).then(() => {
                                // ICE Candidate added successfully.
                            }).catch(err => {
                                console.error('[WebRTCManager] Error adding ICE Candidate:', err);
                            });
                        } else {
                            console.error('[WebRTCManager] PeerConnection not initialized.');
                        }
                        break;

                    case 'pong':
                        // Pong received from mobile.
                        break;

                    case 'error':
                        console.error(`[WebRTCManager] Server Error: ${message.message}`);
                        if (message.message.includes('Another instance has connected')) {
                            // Treat like a forced disconnection
                            this.disableAutomaticSignalingReconnect = true;
                            this._handleConnectionLost(getT()('notifications.connectionLostAnotherInstance'), 'error');
                        }
                        break;

                    case 'toggle':
                        if (this.isMessageTargetedToDesktop(message)) {
                            this.handleToggleMessage(message);
                        }
                        break;

                    case 'toggle:get':
                        if (this.isMessageTargetedToDesktop(message)) {
                            const requesterId = message.clientId || message.sourceClientId || this.targetClientId;
                            this.sendFullToggleState(requesterId);
                        }
                        break;

                    case 'toggle:state':
                        // Received toggle state message (ignored on desktop)
                        break;

                    default:
                        // Unknown message type
                }
            } catch (error) {
                console.error('[WebRTCManager] Error parsing WebSocket message:', event.data, error);
            }
        };

        // If the WS closes unexpectedly, treat it like a disconnection
        this.ws.onclose = () => {
            if (this.suppressNextWsCloseHandling) {
                this.suppressNextWsCloseHandling = false;
                return;
            }
            if (this.isConnected) {
                this._handleConnectionLost(getT()('notifications.connectionLost'));
            }
            if (!this.disableAutomaticSignalingReconnect) {
                this.reconnectSignalingServer();
            }
        };

        this.ws.onerror = (error) => {
            console.error('[WebRTCManager] WebSocket error:', error);
        };
    }

    /**
     * Every way a live pairing ends: tear down, remember we are in a dropped state, and SAY so with a
     * toast. Never a dialog — dropping the phone is usually deliberate and mid-performance, and a modal
     * over the instrument forces the player to stop just to dismiss it. `cleanupConnection` already
     * clears `isConnected` (and so announces the change), which is why no caller sets it too.
     * @param message - Toast text for this particular way of losing the device.
     * @param [kind] - Toast severity.
     */
    _handleConnectionLost(message: string, kind: 'warning' | 'error' = 'warning') {
        this.cleanupConnection();
        this.disconnectedMode = true;
        // No dialog survives the connection it belonged to. Clearing this here keeps the flag from
        // latching true on a dialog React has already discarded, which would swallow later presses of
        // the device button — the only remaining route back to pairing.
        this.isDisconnectionModalVisible = false;
        notifications.showToast(message, kind);
    }

    /**
     * Publish the pairing-modal view state for the React `SensorPairingDialog`. The manager keeps
     * owning the decision (which view, re-entrancy flags) and React only renders. Returns true when
     * handled (always, outside SSR) — React is the only UI.
     */
    _emitReactPairingModal({ view, reconnect = false, sources = [] }: { view: string; reconnect?: boolean; sources?: LocalSensorSource[] }) {
        if (typeof document === 'undefined') {
            return false;
        }
        document.dispatchEvent(new CustomEvent('orbiters:sensor-pairing', {
            detail: {
                open: true,
                view,
                reconnect: Boolean(reconnect),
                pairingInfo: this.buildPairingInfo(),
                sources: Array.isArray(sources) ? sources : [],
            },
        }));
        return true;
    }

    /** Choice view → "connect a new device": resume direct signalling + switch to the QR view. */
    requestDirectConnection(reconnect = false) {
        this.disableAutomaticSignalingReconnect = false;
        this.transitionToDirectConnectionQrModal(reconnect);
    }

    /** The React dialog was dismissed: clear the re-entrancy flag so a later drop can re-open it. */
    notifyPairingClosed() {
        this.isDisconnectionModalVisible = false;
    }

    /**
     * The pairing QR dialog. Four entry points reach it — connect and reconnect,
     * each with and without the local-sensor step ahead of it — and they render
     * the same dialog. Only the wording changes, and whether we track the dialog
     * as visible: that bookkeeping belongs to the reconnect flow, because the
     * device button reads it to decide what to open next.
     *
     * @param [options.reconnect] - Reconnect wording instead of first-connect wording.
     */
    _showPairingQrModal({ reconnect = false }: { reconnect?: boolean; } = {}) {
        const pairingInfo = this.buildPairingInfo();

        return loadQRCode().then((QRCode) => QRCode.toDataURL(pairingInfo, { width: 150 }))
            .then((url: string) => {
                const t = getT();
                const manualEntry = t('sensors.modal.manualEntry');
                const intro = reconnect
                    ? `<p style="margin-bottom: 10px; font-weight: bold;">${t('sensors.modal.disconnectedHeading')}</p>
                    <p style="margin-bottom: 10px;">
                      ${t('sensors.modal.disconnectedDescription')}
                    </p>`
                    : `<p style="margin-bottom: 10px;">${t('sensors.modal.connectDescription')}</p>`;
                const modalContent = `
                  <div style="text-align: center; padding: 15px;">
                    ${intro}
                    <img src="${url}" alt="QR Code" style="display: block; margin: 0 auto; max-width: 150px; height: auto;" />
                    <p style="margin-top: 10px; font-size: 12px; word-break: break-word; color: #555;">
                      ${manualEntry}<br />
                      <a href="${pairingInfo}" target="_blank" style="color: #007bff;">${pairingInfo}</a>
                    </p>
                  </div>
                `;
                const title = t(reconnect ? 'sensors.modal.reconnectTitle' : 'sensors.modal.connectTitle');
                const closed = notifications.showUniversalModal(title, modalContent, t('common.close'));
                if (reconnect) {
                    closed.then(() => {
                        this.isDisconnectionModalVisible = false;
                    });
                    this.isDisconnectionModalVisible = true;
                }
            })
            .catch((error) => {
                if (reconnect) {
                    console.error('[WebRTCManager] Error generating disconnection QR code:', error);
                    notifications.showToast('Error generating disconnection QR code.', 'error');
                    return;
                }
                console.error('[WebRTCManager] Error generating QR code:', error);
                notifications.showToast(getT()('notifications.qrGenerationError'), 'error');
            });
    }

    /**
     * Shows the "Connect External Sensor" modal with a QR code.
     */
    generateConnectionModal(force = false) {
        if (this.isConnected) {
            return;
        }
        if (!force && this.modalGenerated) {
            return;
        }

        if (!this.clientId) {
            setTimeout(() => this.generateConnectionModal(force), 500);
            return;
        }
        if (!force) {
            this.modalGenerated = true;
        }

        const availableLocalSources = this.localSensorRegistry?.getAvailableSources?.() || [];
        if (this._emitReactPairingModal({
            view: availableLocalSources.length > 0 ? 'choice' : 'qr',
            reconnect: false,
            sources: availableLocalSources,
        })) {
            return;
        }
        if (availableLocalSources.length > 0) {
            this.showLocalSensorChoiceModal(availableLocalSources);
            return;
        }

        this._showPairingQrModal({ reconnect: false });
    }

    /**
     * Shows the "Reconnect External Sensor" modal with different text.
     *
     * `force` mirrors the connect modal: a press of the device button must ALWAYS open something.
     * `isDisconnectionModalVisible` only tracks a dialog we believe is on screen, and React can take
     * that dialog away without telling us (the tile unmounts, the cell scrolls out of the feed, the
     * active voice changes) — a stale `true` would then swallow every press, and since a drop no
     * longer opens anything by itself, the button is the only way back in.
     * @param [force] - Open even if a dialog is believed to be visible.
     */
    generateDisconnectionModal(force: boolean = false) {
        if (this.isConnected) {
            return;
        }
        if (!force && this.isDisconnectionModalVisible) {
            return;
        }

        if (!this.clientId) {
            setTimeout(() => this.generateDisconnectionModal(force), 500);
            return;
        }

        const availableLocalSources = this.localSensorRegistry?.getAvailableSources?.() || [];
        if (this._emitReactPairingModal({
            view: availableLocalSources.length > 0 ? 'choice' : 'qr',
            reconnect: true,
            sources: availableLocalSources,
        })) {
            this.isDisconnectionModalVisible = true;
            return;
        }

        notifications.closeModal();

        if (availableLocalSources.length > 0) {
            this.showLocalSensorChoiceModal(availableLocalSources, { reconnect: true });
            return;
        }

        this._showPairingQrModal({ reconnect: true });
    }

    showLocalSensorChoiceModal(sources: LocalSensorSource[] = [], { reconnect = false }: { reconnect?: boolean } = {}) {
        const primarySource = sources[0] || null;
        if (!primarySource) {
            return;
        }

        if (this._emitReactPairingModal({ view: 'choice', reconnect, sources })) {
            this.isDisconnectionModalVisible = reconnect;
            return;
        }

        const t = getT();
        const container = document.createElement('div');
        container.style.display = 'grid';
        container.style.gridTemplateColumns = 'repeat(auto-fit, minmax(220px, 1fr))';
        container.style.gap = '16px';
        container.style.padding = '8px 4px';

        const createColumn = ({ title, description, accent, onClick, diagramSrc, diagramAlt }: {
            title: string;
            description: string;
            accent: string;
            onClick: () => void;
            diagramSrc: string;
            diagramAlt: string;
        }) => {
            const card = document.createElement('div');
            card.setAttribute('role', 'button');
            card.setAttribute('tabindex', '0');
            card.setAttribute('aria-label', title);
            card.style.border = `1px solid ${accent}`;
            card.style.borderRadius = '12px';
            card.style.padding = '16px';
            card.style.display = 'flex';
            card.style.flexDirection = 'column';
            card.style.gap = '10px';
            card.style.minHeight = '160px';
            card.style.background = '#fff';
            card.style.cursor = 'pointer';
            card.style.transition = 'transform 0.15s ease, box-shadow 0.15s ease, background 0.15s ease';

            const activate = () => {
                onClick?.();
            };

            card.addEventListener('click', activate);
            card.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    activate();
                }
            });
            card.addEventListener('mouseenter', () => {
                card.style.transform = 'translateY(-1px)';
                card.style.boxShadow = `0 10px 24px ${accent}22`;
            });
            card.addEventListener('mouseleave', () => {
                card.style.transform = 'translateY(0)';
                card.style.boxShadow = 'none';
            });
            card.addEventListener('focus', () => {
                card.style.transform = 'translateY(-1px)';
                card.style.boxShadow = `0 0 0 3px ${accent}33`;
            });
            card.addEventListener('blur', () => {
                card.style.transform = 'translateY(0)';
                card.style.boxShadow = 'none';
            });

            const heading = document.createElement('div');
            heading.style.fontWeight = '700';
            heading.style.fontSize = '16px';
            heading.textContent = title;

            const body = document.createElement('p');
            body.style.margin = '0';
            body.style.fontSize = '14px';
            body.style.lineHeight = '1.4';
            body.textContent = description;

            const diagram = document.createElement('img');
            diagram.src = diagramSrc;
            diagram.alt = diagramAlt;
            diagram.loading = 'lazy';
            diagram.decoding = 'async';
            diagram.style.display = 'block';
            diagram.style.width = '100%';
            diagram.style.maxWidth = '220px';
            diagram.style.height = 'auto';
            diagram.style.margin = '6px auto 0';
            diagram.style.borderRadius = '8px';

            card.appendChild(heading);
            card.appendChild(body);
            card.appendChild(diagram);
            return card;
        };

        container.appendChild(createColumn({
            title: t('sensors.modal.sharedChoice.useConnected.title'),
            description: t('sensors.modal.sharedChoice.useConnected.description'),
            accent: '#4CAF50',
            diagramSrc: 'https://herbarium.plantasia.space/assets/symbols/current/orbiters/option-A.png',
            diagramAlt: 'Option A diagram',
            onClick: () => {
                this.connectToSharedLocalSource(primarySource);
                notifications.closeModal();
            },
        }));

        container.appendChild(createColumn({
            title: t('sensors.modal.sharedChoice.connectNew.title'),
            description: t('sensors.modal.sharedChoice.connectNew.description'),
            accent: '#007bff',
            diagramSrc: 'https://herbarium.plantasia.space/assets/symbols/current/orbiters/option-B.png',
            diagramAlt: 'Option B diagram',
            onClick: () => {
                this.disableAutomaticSignalingReconnect = false;
                this.transitionToDirectConnectionQrModal(reconnect);
            },
        }));

        this.isDisconnectionModalVisible = reconnect;
        notifications.showUniversalModal(
            reconnect ? t('sensors.modal.reconnectTitle') : t('sensors.modal.connectTitle'),
            container,
            t('common.close')
        ).then(() => {
            this.isDisconnectionModalVisible = false;
        });
    }

    showDirectConnectionQrModal(reconnect = false) {
        if (reconnect) {
            this.generateDisconnectionModalQrOnly();
            return;
        }
        this.generateConnectionModalQrOnly();
    }

    transitionToDirectConnectionQrModal(reconnect = false) {
        // React owns the dialog — switching choice→QR is just a view change, no DOM hidden-event dance.
        if (this._emitReactPairingModal({ view: 'qr', reconnect })) {
            this.isDisconnectionModalVisible = reconnect;
            return;
        }
        const modalElement = document.getElementById('universalModal');
        if (!modalElement) {
            this.showDirectConnectionQrModal(reconnect);
            return;
        }

        const handleHidden = () => {
            modalElement.removeEventListener('hidden.ui-core.modal', handleHidden);
            this.showDirectConnectionQrModal(reconnect);
        };

        modalElement.addEventListener('hidden.ui-core.modal', handleHidden, { once: true });
        notifications.closeModal();
    }

    generateConnectionModalQrOnly() {
        if (this._emitReactPairingModal({ view: 'qr', reconnect: false })) {
            return;
        }
        this._showPairingQrModal({ reconnect: false });
    }

    generateDisconnectionModalQrOnly() {
        if (this._emitReactPairingModal({ view: 'qr', reconnect: true })) {
            this.isDisconnectionModalVisible = true;
            return;
        }
        this._showPairingQrModal({ reconnect: true });
    }

    /**
     * The device button: the one way pairing opens. Shows whichever step comes next — a first
     * connection, or reconnecting the device that dropped.
     */
    handleConnectionButtonClick() {
        // The button only turns red after a device HAS paired and then dropped, so the next step it
        // offers is getting that same device back: the reconnect view, which tells you to re-open the
        // mobile client (it retries on its own) and still carries a QR for a fresh tab. Showing
        // first-time pairing copy there described the wrong step. Before any device has paired, it is
        // a first connection and shows exactly that.
        // Opening stays passive either way: it publishes a view and sends nothing. Only an explicit
        // "connect a new device" resumes direct signaling ownership.
        if (this.disconnectedMode) {
            this.generateDisconnectionModal(true);
            return;
        }
        this.generateConnectionModal(true);
    }

    /**
     * Creates a RTCPeerConnection and sends an offer to the mobile.
     */
    createAndSendOffer() {
        if (!this.targetClientId) {
            return;
        }
        if (this.peerConnection) {
            return;
        }

        this.peerConnection = new RTCPeerConnection();

        // 1) ICE candidates
        this.peerConnection.onicecandidate = (e) => {
            if (e.candidate) {
                this.ws!.send(JSON.stringify({
                    type: 'candidate',
                    candidate: e.candidate,
                    targetClientId: this.targetClientId
                }));
            }
        };

        // 2) ICE connection state: if we get disconnected/failed, we do immediate cleanup
        this.peerConnection.oniceconnectionstatechange = () => {
            const state = this.peerConnection!.iceConnectionState;
            if (state === 'disconnected' || state === 'failed') {
                this._handleConnectionLost(getT()('notifications.connectionLost'));
            }
        };

        // 3) Create DataChannel
        this.dataChannel = this.peerConnection.createDataChannel('sensorData');

        // 4) DataChannel event handling
        this.dataChannel.onopen = () => {
            // Latch BEFORE `isConnected`: its setter dispatches connection-changed synchronously, and
            // the header reads both in that handler. Set after, and the first pair is announced while
            // "has a device paired" still says no — the button stays hidden until some later event.
            this.hasPairedThisSession = true;
            this.isConnected = true;
            this.clearAutomaticTakeoverState();
            this.disconnectedMode = false;
            notifications.closeModal();
            this.isDisconnectionModalVisible = false;
            this.startOwnedLocalSensorSource();
            this.sendWelcomeMessage();
            // Clear the target set FIRST. A fresh pairing starts driving NOTHING — the
            // player picks the decks on the phone — and everything below describes the world against
            // that set, so clearing it afterwards would send a re-paired phone the dimensions and
            // enables of whichever deck the PREVIOUS pairing was driving, with nothing to correct it.
            this.setPhoneTargets([]);
            this.sendDimensionsList();
            this.sendDimensionActive(this.getActiveDimensionId());
            // The toggle snapshot MIRRORS the desktop's real enables, so connecting changes no state
            // on either side; it only reports it.
            this.sendFullToggleStateDC();
            this.sendOrbitersList();
        };
        this.dataChannel.onmessage = (event) => {
            try {
                const message = JSON.parse(event.data);
                this.handleDataChannelMessage(message);
            } catch (err) {
                console.error('[WebRTCManager][DC RX] JSON parse error:', err, 'payload:', event.data);
            }
        };
        this.dataChannel.onerror = (error) => {
            console.error('[WebRTCManager] DataChannel error:', error);
        };
        this.dataChannel.onclose = () => {
            this._handleConnectionLost(getT()('notifications.connectionLost'));
        };

        // 5) Create SDP Offer
        this.peerConnection.createOffer()
            .then((offer) => this.peerConnection!.setLocalDescription(offer))
            .then(() => {
                this.ws!.send(JSON.stringify({
                    type: 'offer',
                    offer: this.peerConnection!.localDescription,
                    targetClientId: this.targetClientId
                }));
            })
            .catch((error) => console.error('[WebRTCManager] Error creating SDP offer:', error));
    }

    /**
     * DataChannel message parsing: sensorData, ack, etc.
     */
    handleDataChannelMessage(message: WireMessage | null | undefined) {
        if (!message || typeof message !== 'object') {
            return;
        }

        switch (message.type) {
            case 'sensorData':
                this.processExternalSensorData(message.payload, message.dimension);
                break;
            case 'dimensions:get':
                this.sendDimensionsList();
                break;
            case 'dimension:set':
                this.handleDimensionSet(message);
                this.publishLocalControlMessage(message);
                break;
            case 'dimension:active':
                this.publishLocalControlMessage(message);
                break;
            case 'body:set':
                this.handleBodySet(message);
                this.publishLocalControlMessage(message);
                break;
            case 'pong':
            case 'ack':
                // Handshake/keepalive responses - nothing required.
                break;
            case 'toggle':
                this.handleToggleMessage(message);
                this.publishLocalControlMessage(message);
                break;
            case 'toggle:get':
                this.sendFullToggleStateDC();
                break;
            case 'toggle:state':
                this.applyToggleStateSnapshot(message.states);
                this.publishLocalControlMessage(message);
                break;
            case 'orbiters:get':
                this.sendOrbitersList();
                break;
            case 'orbiters:select':
                this.handleOrbitersSelect(message);
                break;
            default:
                // Unknown message type
        }
    }

    /**
     * A phone frame, into the SensorController.
     * @param dimension - The dimension the phone is on: a Moon or Star one (`moon:II`)
     * routes the frame there; a World one, or none, leaves it to the dimension each deck is playing.
     * A relayed frame carries it in its payload.
     */
    processExternalSensorData(payload: WireMessage | null | undefined, dimension: string | null = payload?.dimension ?? null) {
        if (!payload || typeof payload !== 'object') {
            return;
        }
        const { alpha, beta, gamma } = payload;
        const sensorData = {
            alpha: typeof alpha === 'number' ? alpha : 0,
            beta: typeof beta === 'number' ? beta : 0,
            gamma: typeof gamma === 'number' ? gamma : 0
        };

        // Republish to the local relay FIRST, and unconditionally. "Drive none" is a statement about
        // THIS desktop's orbiters; the other tabs sharing this phone made their own choices and are
        // owed the samples either way. Below the drive gate, a fresh pairing (which now starts with
        // no deck selected) silenced the shared source for every consumer until the player happened
        // to tap a deck here.
        if (this.localSensorMode === 'owned-direct' && this.localSourceId) {
            this.localSensorBridge?.publishFrame(this.localSourceId, { ...sensorData, dimension });
        }

        // Nothing selected to drive → drop the frame for this client's own orbiters.
        const targets = this.getSensorTargets();
        if (!targets.length) {
            return;
        }
        try {
            const sensorController = this.phoneSensorController();
            if (!sensorController) {
                console.warn('[WebRTCManager] SensorController not initialized; dropping external sensor data.');
                return;
            }
            // Re-assert the targets on the frame itself, so a set picked before the controller
            // existed still reaches it.
            sensorController.setExternalTargetVoices(targets);
            sensorController.setExternalSensorData(sensorData, dimension);
        } catch (error) {
            console.error('[WebRTCManager] Failed to update SensorController:', (error as Error).message);
        }
    }

    /**
     * If the server forcibly closes or we want to attempt a new connection.
     */
    reconnectSignalingServer() {
        setTimeout(() => {
            this.initializeSignalingServer();
        }, 5000);
    }

    /**
     * Optionally send a welcome message on the data channel, if needed.
     */
    sendWelcomeMessage() {
        const welcomeMessage = { type: 'welcome', message: 'Hello Mobile! Connection established.' };
        this.sendMessageOverDataChannel(welcomeMessage);
    }

    /**
     * Test function to send data if needed.
     */
    sendSensorDataToMobile(data: unknown) {
        this.sendMessageOverDataChannel({ type: 'sensorData', payload: data });
    }

    /**
     * Example testing method
     */
    sendTestData() {
        const testData = { test: 'Test message from desktop to mobile.', timestamp: Date.now() };
        this.sendSensorDataToMobile(testData);
    }

    /**
     * Cleans up the existing WebRTC connection, DataChannel, etc.
     */
    cleanupConnection() {
        this.disconnectSharedLocalSource({ showReconnect: false });
        this.stopOwnedLocalSensorSource();
        if (this.peerConnection) {
            this.peerConnection.onicecandidate = null;
            this.peerConnection.oniceconnectionstatechange = null;
            this.peerConnection.close();
            this.peerConnection = null;
        }
        if (this.dataChannel) {
            this.dataChannel.onopen = null;
            this.dataChannel.onmessage = null;
            this.dataChannel.onerror = null;
            this.dataChannel.onclose = null;
            this.dataChannel.close();
            this.dataChannel = null;
        }
        this.targetClientId = null;
        this.isConnected = false;
        this.modalGenerated = false;
    }

    startOwnedLocalSensorSource() {
        if (!this.localSensorRegistry || !this.localSensorBridge) {
            return;
        }

        if (!this.localSourceId) {
            this.localSourceId = createLocalSourceId();
        }

        this.localSensorMode = 'owned-direct';
        this.localOwnerInstanceId = this.localSensorRegistry.instanceId;
        this.localSensorRegistry.publishOwnerConnected({
            sourceId: this.localSourceId,
            connectedAt: Date.now(),
            label: 'Mobile sensor',
            pairingInfo: this.buildPairingInfo(),
        });

        if (this.localSensorHeartbeatId) {
            clearInterval(this.localSensorHeartbeatId);
        }
        this.localSensorHeartbeatId = setInterval(() => {
            this.localSensorRegistry?.publishHeartbeat(this.localSourceId);
        }, LOCAL_SENSOR_HEARTBEAT_MS);
    }

    stopOwnedLocalSensorSource() {
        if (this.localSensorHeartbeatId) {
            clearInterval(this.localSensorHeartbeatId);
            this.localSensorHeartbeatId = null;
        }

        if (this.localSensorMode === 'owned-direct' && this.localSourceId) {
            this.localSensorRegistry?.publishOwnerDisconnected(this.localSourceId);
        }

        if (this.localSensorMode === 'owned-direct') {
            this.localSensorMode = 'none';
            this.localOwnerInstanceId = null;
            this.localSourceId = null;
        }
    }

    connectToSharedLocalSource(source: LocalSensorSource | null | undefined) {
        const sourceId = typeof source === 'string' ? source : source?.sourceId;
        if (!sourceId || !this.localSensorBridge) {
            return;
        }

        if (this.localSharedUnsubscribe) {
            this.localSharedUnsubscribe();
            this.localSharedUnsubscribe = null;
        }
        if (this.localSharedControlUnsubscribe) {
            this.localSharedControlUnsubscribe();
            this.localSharedControlUnsubscribe = null;
        }

        this.localSharedUnsubscribe = this.localSensorBridge.subscribe(sourceId, (payload: WireMessage) => {
            this.processExternalSensorData(payload);
        });
        this.localSharedControlUnsubscribe = this.localSensorBridge.subscribeControls(sourceId, (message: WireMessage) => {
            this.applyLocalSharedControlMessage(message);
        });
        this.localSensorMode = 'shared-consumer';
        this.localSourceId = sourceId;
        this.localOwnerInstanceId = typeof source === 'object' ? source?.ownerInstanceId ?? null : null;
        this.localSharedSourceMeta = typeof source === 'object' ? { ...source } : { sourceId };
        // Same ordering rule as the data-channel open: latch before the announcing write.
        this.hasPairedThisSession = true;
        this.isConnected = true;
        this.disconnectedMode = false;
        this.isDisconnectionModalVisible = false;
        notifications.closeModal();
    }

    disconnectSharedLocalSource({ showReconnect = false } = {}) {
        if (this.localSharedUnsubscribe) {
            this.localSharedUnsubscribe();
            this.localSharedUnsubscribe = null;
        }
        if (this.localSharedControlUnsubscribe) {
            this.localSharedControlUnsubscribe();
            this.localSharedControlUnsubscribe = null;
        }

        const wasSharedConsumer = this.localSensorMode === 'shared-consumer';
        if (wasSharedConsumer) {
            this.localSensorMode = 'none';
            this.localSourceId = null;
            this.localOwnerInstanceId = null;
            this.localSharedSourceMeta = null;
            this.isConnected = false;
            if (showReconnect) {
                this.disconnectedMode = true;
            }
        }
    }

    publishLocalControlMessage(message: WireMessage) {
        if (this.localSensorMode !== 'owned-direct' || !this.localSourceId || !message) {
            return;
        }

        const supportedTypes = new Set(['dimension:set', 'dimension:active', 'body:set', 'toggle', 'toggle:state']);
        if (!supportedTypes.has(message.type)) {
            return;
        }

        this.localSensorBridge?.publishControl(this.localSourceId, message);
    }

    applyLocalSharedControlMessage(message: WireMessage | null | undefined) {
        if (!message || typeof message !== 'object') {
            return;
        }

        switch (message.type) {
            case 'dimension:set':
            case 'dimension:active':
                this.handleDimensionSet(message);
                break;
            case 'body:set':
                this.handleBodySet(message);
                break;
            case 'toggle':
                this.handleToggleMessage(message);
                break;
            case 'toggle:state':
                this.applyToggleStateSnapshot(message.states);
                break;
            default:
                break;
        }
    }

    attemptSharedSourceTakeover(_pairingInfo: unknown) {
        return false;
    }

    clearAutomaticTakeoverState() {
        return;
    }

    buildPairingInfo() {
        const { baseUrl, wsUrl } = resolveConnectEndpoints();
        const uniqueId = UNIQUE_ID;
        return `${baseUrl}?uniqueId=${uniqueId}&wsUrl=${encodeURIComponent(wsUrl)}`;
    }

    /**
     * Registers listeners to mirror local sensor toggle changes to connected mobile clients.
     */
    registerToggleSync() {
        document.addEventListener('sensorToggleChanged', this.handleSensorToggleEvent);
    }

    registerDimensionSync() {
        document.addEventListener('orbiters:dimension-changed', this.handleDimensionChanged);
    }

    /**
     * Handles toggle events emitted by the SensorController.
     * @param event - The dispatched toggle event.
     */
    handleSensorToggleEvent(event: Event) {
        const detail = (event as CustomEvent | null)?.detail;
        if (!detail) {
            return;
        }
        const { key, value, source, dimension, voiceId } = detail;
        if (source === 'remote') {
            return; // Prevent echoing remote updates back to mobile.
        }
        // The phone's lamps describe ITS primary deck. Every deck announces on the same document,
        // stamped with its voice; another deck's switch moving is not the phone's news, and with no
        // deck selected the phone has no lamps to move. A null voiceId is the single-orbiter case.
        const scope = this.phoneScopeVoiceId();
        if (voiceId && voiceId !== scope) return;
        if (!voiceId && scope === null && this.localSensorMode !== 'shared-consumer') return;
        this.sendToggleUpdate(key, value, dimension);
    }

    handleDimensionChanged(event: Event) {
        // Every deck dispatches this on the same document, stamped with the voice it belongs to. The
        // phone's tabs describe the deck the PHONE drives, so a sibling tile switching
        // dimension on screen is not the phone's news — forwarding it would move the phone's tabs (and
        // the toggle snapshot under them) to a dimension of an orbiter it is not touching. A null
        // voiceId is the single-orbiter case and always applies.
        const voiceId = (event as CustomEvent | null)?.detail?.voiceId ?? null;
        const [primaryTargetId] = this.getPhoneTargets();
        if (voiceId && primaryTargetId && voiceId !== primaryTargetId) {
            return;
        }

        const detail = (event as CustomEvent | null)?.detail;
        const nextDimension = detail?.dimensionId ?? detail?.activeDimensionId ?? this.getActiveDimensionId();
        if (!nextDimension) {
            return;
        }
        this.sendDimensionActive(nextDimension);
        this.sendToggleSnapshotForDimension(nextDimension);
    }

    /**
     * Sends a single toggle update to the connected mobile client.
     * @param key - The toggle identifier ('sX', 'sY', 'sZ').
     * @param value - The toggle state.
     */
    sendToggleUpdate(key: string, value: boolean, dimension: string | null = null) {
        const resolvedDimension = dimension ?? this.getActiveDimensionId() ?? 'default';
        const payload: WireMessage = { type: 'toggle', key, value: !!value };
        if (resolvedDimension) {
            payload.dimension = resolvedDimension;
        }

        if (!this.sendMessageOverDataChannel(payload)) {
            // DataChannel not open; toggle update dropped.
        }
    }

    // Helpers for DC toggle sync
    isDataChannelOpen() {
        return !!(this.dataChannel && this.dataChannel.readyState === 'open');
    }

    sendMessageOverDataChannel(message: WireMessage): boolean | void {
        if (!this.isDataChannelOpen()) {
            return false;
        }
        try {
            this.dataChannel!.send(JSON.stringify(message));
            return true;
        } catch (error) {
            console.error('[WebRTCManager] Failed to send DataChannel message:', message, error);
            return false;
        }
    }

    sendFullToggleStateDC() {
        if (!this.isDataChannelOpen()) return;
        const sensorController = this.phoneSensorController();
        if (!sensorController) {
            this.sendMessageOverDataChannel({
                type: 'toggle:state',
                dimension: 'default',
                states: { sX: false, sY: false, sZ: false },
            });
            return;
        }

        const snapshot = sensorController.getAllDimensionToggleStates({ voiceId: this.phoneScopeVoiceId() });
        Object.entries(snapshot).forEach(([dimensionId, states]) => {
            this.sendMessageOverDataChannel({
                type: 'toggle:state',
                dimension: dimensionId,
                states,
            });
        });
    }

    sendToggleSnapshotForDimension(dimensionId: string | null) {
        const sensorController = this.phoneSensorController();
        if (!sensorController) {
            return;
        }
        const snapshot = sensorController.getToggleStates(dimensionId, this.phoneScopeVoiceId());
        this.sendMessageOverDataChannel({
            type: 'toggle:state',
            dimension: dimensionId ?? 'default',
            states: snapshot,
        });
    }

    /**
     * The world-mode controller everything sent TO THE PHONE is described against.
     *
     * The phone's primary target first: its dimension tabs must describe the orbiter it is
     * actually driving, not whichever tile the mouse last touched. Falls back to the focused voice
     * while the phone has selected nothing, so the tabs still render before the first deck tap.
     */
    getWorldModeController() {
        const [primaryTargetId] = this.getPhoneTargets();
        if (primaryTargetId) {
            const worldMode = voiceRegistry.get(primaryTargetId)?.worldMode ?? null;
            if (worldMode) return worldMode;
        }
        return voiceRegistry.getActive()?.worldMode ?? null;
    }

    getAvailableDimensionDefinitions() {
        const worldMode = this.getWorldModeController();
        if (worldMode?.getAvailableDimensions) {
            try {
                const defs = worldMode.getAvailableDimensions();
                if (Array.isArray(defs) && defs.length) {
                    return defs
                        .map((entry) => ({
                            id: entry?.id ?? entry?.dimensionId ?? entry,
                            label: entry?.label ?? entry?.name ?? entry?.id ?? entry,
                        }))
                        .filter((entry) => Boolean(entry.id));
                }
            } catch (error) {
                console.warn('[WebRTCManager] Failed to read dimensions from WorldModeController:', error);
            }
        }

        const dimensionList = worldMode?.dimensionList;
        if (Array.isArray(dimensionList) && dimensionList.length) {
            const mapped = dimensionList
                .map((entry) => ({
                    id: entry?.id ?? entry,
                    label: entry?.label ?? entry?.id ?? entry,
                }))
                .filter((entry) => Boolean(entry.id));
            if (mapped.length) {
                return mapped;
            }
        }

        return WORLD_DIMENSION_KEYS.map((id) => ({ id, label: id }));
    }

    getActiveDimensionId() {
        const worldMode = this.getWorldModeController();
        if (!worldMode) {
            return null;
        }
        if (typeof worldMode.getActiveDimensionId === 'function') {
            try {
                return worldMode.getActiveDimensionId();
            } catch (error) {
                console.warn('[WebRTCManager] Unable to query active dimension:', error);
            }
        }
        return worldMode.activeDimensionId ?? null;
    }

    buildDimensionListPayload() {
        const definitions = this.getAvailableDimensionDefinitions();
        const items = definitions.map((entry) => entry.id);
        const active = this.getActiveDimensionId() ?? (items[0] ?? 'default');
        const sensorController = this.phoneSensorController();
        const states = sensorController ? sensorController.getAllDimensionToggleStates({ voiceId: this.phoneScopeVoiceId() }) : {};
        return {
            items,
            active,
            states,
        };
    }

    sendDimensionsList() {
        const payload = this.buildDimensionListPayload();
        const definitions = this.getAvailableDimensionDefinitions();
        const { body, dimension } = this.getActiveBody();
        // `items`, `definitions` and `active` stay the World's, as an older phone reads them; `bodies`,
        // `body` and `bodyDimension` are the Moon's and the Star's, which it ignores.
        this.sendMessageOverDataChannel({
            type: 'dimensions:list',
            items: payload.items,
            active: payload.active,
            states: payload.states,
            definitions,
            mapped: this.getMappedAxes(),
            bodies: this.getBodyDimensionDefinitions(),
            body,
            bodyDimension: dimension,
        });
    }

    /**
     * The Moon's and the Star's dimensions switched on, on the phone's deck (its released rack's
     * answer), as the phone draws them: `{ moon: [{ id: 'moon:I', label: 'I' }], star: [] }`. An
     * Orbiter saved before racks has none.
     */
    getBodyDimensionDefinitions() {
        const on = this.phoneDeckModules()?.bodyDimensions?.() ?? null;
        return Object.fromEntries(BUS_BODIES.map((body) => [
            body,
            (on?.[body] ?? []).map((dimension: string) => ({ id: busDimensionId(body, dimension), label: dimension })),
        ]));
    }

    /** The body the phone deck's camera is on, and the Moon or Star dimension picked there (null on the World). */
    getActiveBody() {
        const id = this.phoneScopeVoiceId();
        if (!id) return { body: 'world', dimension: null };
        return { body: getCameraFocus(id), dimension: getCameraAxes(id) };
    }

    /** Does that deck have this Moon or Star dimension (`moon:II`) switched on? */
    deckHasDimension(voiceId: string, dimensionId: string): boolean {
        const at = parseBusDimensionId(dimensionId);
        const on = voiceRegistry.get(voiceId)?.rack?.modules?.bodyDimensions?.()?.[at?.body as string] ?? [];
        return Boolean(at) && on.includes(at!.dimension);
    }

    /** One `body:active` per tick: a pick moves the focus and then the axes, and the phone needs the last. */
    scheduleBodyActiveSync() {
        if (this._bodySyncScheduled || !this.isDataChannelOpen()) return;
        this._bodySyncScheduled = true;
        queueMicrotask(() => {
            this._bodySyncScheduled = false;
            const active = this.getActiveBody();
            // The phone's own pick, still on its way through the stage: saying the old one now would
            // flick the phone back to it for a moment. Asked again once it has landed, so a pick on
            // screen in the meantime is still told.
            const pick = this._phoneBodyPick;
            const wait = pick ? pick.at + 500 - Date.now() : 0;
            if (wait > 0 && pick!.body === active.body && pick!.dimension !== active.dimension) {
                setTimeout(() => this.scheduleBodyActiveSync(), wait);
                return;
            }
            this.sendBodyActive(active);
        });
    }

    sendBodyActive({ body, dimension }: { body: string; dimension: string | null }) {
        this.sendMessageOverDataChannel({ type: 'body:active', body, dimension });
        if (dimension) this.sendToggleSnapshotForDimension(dimension);
    }

    /**
     * The phone picked a body, and on the Moon or the Star one of its dimensions: every deck the phone
     * drives takes its camera there, and the stage picks it, as a tap on the rail does. The
     * phone's frames and toggles name the dimension themselves, so they reach it even where a stage
     * keeps no pick (a Studio).
     */
    handleBodySet(message: WireMessage | null | undefined) {
        const body = ['world', ...BUS_BODIES].includes(message?.body) ? message!.body : null;
        if (!body) return;
        const ids = this.getSensorTargets();
        const offered = body === 'world' ? [] : this.getBodyDimensionDefinitions()[body].map((entry: { id: string }) => entry.id);
        const dimension = body === 'world' ? null : message?.dimension ?? null;
        if (!ids.length || (body !== 'world' && !offered.includes(dimension))) {
            // Driving nothing, or a dimension this deck does not have: re-state the truth.
            this.sendBodyActive(this.getActiveBody());
            return;
        }
        this._phoneBodyPick = { body, dimension, at: Date.now() };
        // A deck without that dimension switched on stays where it is. The axes are set here too, for
        // a deck no stage shows (the screen on another Orbiter); a stage that does then picks the same.
        for (const id of ids) {
            if (dimension && !this.deckHasDimension(id, dimension)) continue;
            setCameraFocus(id, body);
            setCameraAxes(id, dimension);
            requestCameraAxes(id, dimension);
        }
        this.sendBodyActive({ body, dimension });
    }

    sendDimensionActive(dimensionId: string | null) {
        const resolved = dimensionId ?? this.getActiveDimensionId();
        if (!resolved) {
            return;
        }
        this.sendMessageOverDataChannel({ type: 'dimension:active', name: resolved });
    }

    // ---- The mobile A/B/C/D orbiter selector -------------------------------------------------

    /** Best-effort human label for an orbiter voice (its track title); null → the phone shows the slot letter. */
    getOrbiterLabel(voice: WireMessage | null | undefined) {
        const track =
            voice?.audioEngine?.trackData?.track ??
            voice?.trackData?.track ??
            null;
        const label = track?.title ?? track?.name ?? null;
        return typeof label === 'string' && label.trim() ? label.trim() : null;
    }

    /** Best-effort accent color for an orbiter voice, read off its theme root's `--color1`; null if absent. */
    getOrbiterColor(voice: WireMessage | null | undefined) {
        const el = voice?.themeRoot;
        if (!el || typeof getComputedStyle !== 'function' || !(el instanceof Element)) {
            return null;
        }
        try {
            const color = getComputedStyle(el).getPropertyValue('--color1')?.trim();
            return color || null;
        } catch (_error) {
            return null;
        }
    }

    /** One entry per orbiter (max 4). Slot letters follow the DESKTOP stage order when the layout is
     *  slotted (so the phone's A/B/C/D matches the desktop), else registration order.
     *
     *  `active` is the slots the PHONE is driving — its own set, NOT the screen's selection.
     *  It used to echo `voiceRegistry.getSelection()`, which is what made a click on screen silently
     *  repoint the phone: the roster is published on every selection change, so the phone's lit slots
     *  followed the mouse. Now the screen can move freely underneath and the phone keeps its decks. */
    buildOrbitersListPayload() {
        // Always source the slots from the LIVE registered voices, so the picker never vanishes if the
        // published stage order is momentarily stale (a reconcile can leave `getSlotOrder()` pointing at
        // ids that just unregistered). Assign each voice its DESKTOP slot letter by stage index when the
        // order still contains it (so phone B == desktop B); the rest fill the remaining free letters in
        // list order. This keeps letters unique and the picker always populated.
        const voices = voiceRegistry.all().slice(0, ORBITER_SLOT_LETTERS.length);
        const byId = new Map(voices.map((voice) => [voice.id, voice]));
        const slots = assignOrbiterSlots(voices.map((voice) => voice.id), voiceRegistry.getSlotOrder?.())
            .map(({ id, slotIndex }) => {
                const voice = byId.get(id);
                return {
                    slot: ORBITER_SLOT_LETTERS[slotIndex],
                    id,
                    label: this.getOrbiterLabel(voice),
                    color: this.getOrbiterColor(voice),
                    available: true,
                };
            });
        const driven = new Set(this.getPhoneTargets());
        const active = slots.filter((s) => driven.has(s.id)).map((s) => s.slot);
        return { type: 'orbiters:list', slots, active };
    }

    /** Publish the current A/B/C/D roster to the phone (no-op when no DataChannel is open). */
    sendOrbitersList() {
        this.sendMessageOverDataChannel(this.buildOrbitersListPayload());
    }

    /** Coalesce a burst of registry notifications (a multi-slot select fires several) into ONE roster
     *  send on the next microtask, so the phone never renders an intermediate selection. */
    scheduleOrbitersListSync() {
        if (this._orbitersListSyncScheduled) {
            return;
        }
        this._orbitersListSyncScheduled = true;
        const flush = () => {
            this._orbitersListSyncScheduled = false;
            this.sendOrbitersList();
        };
        if (typeof queueMicrotask === 'function') {
            queueMicrotask(flush);
        } else {
            Promise.resolve().then(flush);
        }
    }

    /**
     * The orbiters an incoming SENSOR FRAME should drive on this client.
     *
     * Two different clients reach the external sensor path and they must not be answered the same
     * way. The OWNER is paired to the phone over a DataChannel, hears its `orbiters:select`, and
     * therefore has a phone set — an empty one means the player said "drive none", and that is
     * obeyed. A SHARED CONSUMER (a second tab that adopted the already-paired phone through the
     * local relay) has no DataChannel and can never receive a selection, so an empty set there is not
     * an instruction, it is silence — and reading it as "drive none" made that whole feature dead.
     * A consumer follows the SCREEN's focus, which is what it did before the phone had a set at all.
     */
    getSensorTargets() {
        if (this.localSensorMode === 'shared-consumer') {
            return voiceRegistry.getFocusTargets?.() ?? [];
        }
        return this.getPhoneTargets();
    }

    /**
     * The deck everything sent TO THE PHONE describes: its primary (first-tapped) target, or the
     * focused deck for a shared consumer that follows the screen. `null` when this phone drives
     * nothing — its lamps then read off, because it can press none of them.
     */
    phoneScopeVoiceId() {
        const [primary] = this.getSensorTargets();
        return primary ?? null;
    }

    /** The orbiters the phone is driving, pruned to the ones still registered. Read this, never the
     *  raw field: a voice can unregister between a tap and the next frame. */
    getPhoneTargets() {
        if (!this._phoneTargetIds.length) return this._phoneTargetIds;
        const registered = new Set(voiceRegistry.all().map((voice) => voice.id));
        return this._phoneTargetIds.filter((id) => registered.has(id));
    }

    /** Replace the phone's target set: remember it, tell the sensor controller (when one exists), and
     *  re-publish the roster so the phone's lit slots agree with what is actually being driven. */
    setPhoneTargets(ids: string[]) {
        const before = this.phoneScopeVoiceId();
        this._phoneTargetIds = Array.isArray(ids) ? [...new Set(ids.filter(Boolean))] : [];
        SensorController.getExistingInstance()?.setExternalTargetVoices(this.getPhoneTargets());
        this.scheduleOrbitersListSync();
        this.watchPhoneDeckAxes();
        this.describePhoneDeckIfChanged(before);
    }

    /**
     * Everything the phone shows besides the roster — its dimension tabs and its lamps — describes
     * its primary deck. When that deck changes (a tap, or the old primary leaving), the phone has to
     * be told about the new one, or its tabs and lamps keep describing a deck it no longer drives.
     */
    describePhoneDeckIfChanged(previousPrimaryId: string | null) {
        if (this.phoneScopeVoiceId() === previousPrimaryId || !this.isDataChannelOpen()) return;
        this.sendDimensionsList();
        this.sendFullToggleStateDC();
    }

    /** Drop targets whose voice has gone. Only writes (and only re-publishes) when something actually
     *  left, so the roster subscription this runs from does not loop. */
    prunePhoneTargets() {
        const kept = this.getPhoneTargets();
        if (kept.length === this._phoneTargetIds.length) return;
        const before = this.phoneScopeVoiceId();
        this._phoneTargetIds = kept;
        SensorController.getExistingInstance()?.setExternalTargetVoices(kept);
        this.describePhoneDeckIfChanged(before);
    }

    /**
     * Apply a phone slot selection.
     *
     * This ONLY moves the phone's own target set. It deliberately does not touch
     * `voiceRegistry`: it used to call `setActive` + `addToSelection`, which meant a tap on the phone
     * stole the screen's focus and collapsed whatever multi-selection the player had made with the
     * mouse — the other half of the same fight that made the screen repoint the phone.
     *
     * An empty selection is a real instruction ("drive none"), not a no-op, and now silences the
     * sensor TOGGLES as well as the frames: a toggle pressed with no deck selected used to run
     * straight into the realm-wide controller and drive every orbiter at once.
     */
    handleOrbitersSelect(message: WireMessage | null | undefined) {
        const voices = voiceRegistry.all();
        let ids;
        if (Array.isArray(message?.ids) && message.ids.length) {
            // Preferred: the phone echoes the exact voice ids from the last roster — immune to slot
            // re-indexing if an orbiter opened/closed between the roster send and this tap.
            const registered = new Set(voices.map((voice) => voice.id));
            ids = message.ids.filter((id: string) => registered.has(id));
        } else if (Array.isArray(message?.slots) && message.slots.length) {
            // Fallback (ids absent): map slot letters via the SAME order the roster used (stage order when
            // slotted, else registration order) so the mapping is symmetric with buildOrbitersListPayload.
            const order = voiceRegistry.getSlotOrder?.();
            const slotted = Array.isArray(order) && order.length;
            const registered = new Set(voices.map((voice) => voice.id));
            ids = message.slots
                .map((slot: string) => {
                    const index = ORBITER_SLOT_LETTERS.indexOf(slot);
                    if (index < 0) return null;
                    return (slotted ? order[index] : voices[index]?.id) ?? null;
                })
                .filter((id: string | null) => id && registered.has(id)); // drop any stage-slot id no longer registered
        } else {
            ids = [];
        }
        // Empty is a valid target set, not a failure: it is how the phone says "drive none".
        this.setPhoneTargets(ids);
    }

    handleDimensionSet(message: WireMessage | null | undefined) {
        const requested = message?.name ?? message?.dimension ?? null;
        if (!requested) {
            return;
        }

        const available = new Set(this.getAvailableDimensionDefinitions().map((entry) => entry.id));
        if (!available.has(requested)) {
            console.warn('[WebRTCManager] Ignoring dimension:set for unknown dimension:', requested);
            return;
        }

        // Apply the dimension change to every orbiter this client is driving with the phone
        // — each voice owns its own OrbiterModeController, and the phone's tabs belong to the phone's
        // decks, not to the screen's selection.
        const ids = this.getSensorTargets();
        if (!ids.length) {
            // Driving nothing: the desktop did not move, so confirming the requested dimension would
            // leave the phone's tabs describing a switch that never happened — and it would then stamp
            // its frames and toggles with a dimension nothing is on. Re-state the truth instead, the
            // same way a refused toggle does.
            const actual = this.getActiveDimensionId();
            if (actual) {
                this.sendDimensionActive(actual);
                this.sendToggleSnapshotForDimension(actual);
            }
            return;
        }
        for (const id of ids) {
            const worldMode = voiceRegistry.get(id)?.worldMode;
            if (typeof worldMode?.setActiveDimension !== 'function') continue;
            try {
                worldMode.setActiveDimension(requested, { source: 'remote-mobile' });
            } catch (error) {
                console.error('[WebRTCManager] Failed to set active dimension for voice', id, error);
            }
        }

        this.sendDimensionActive(requested);
        this.sendToggleSnapshotForDimension(requested);
    }

    sendFullToggleState(targetClientId: string | null) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            return;
        }

        const sensorController = this.phoneSensorController();
        const snapshot = sensorController
            ? sensorController.getAllDimensionToggleStates({ voiceId: this.phoneScopeVoiceId() })
            : { default: { sX: false, sY: false, sZ: false } };

        Object.entries(snapshot).forEach(([dimensionId, states]) => {
            const payload = {
                type: 'toggle:state',
                targetClientId,
                dimension: dimensionId,
                states,
            };
            this.ws!.send(JSON.stringify(payload));
        });
    }

    applyToggleStateSnapshot(states: Record<string, unknown> | null | undefined) {
        if (!states || typeof states !== 'object') return;
        const sensorController = this.phoneSensorController();
        if (!sensorController) {
            return;
        }
        Object.entries(states).forEach(([key, value]) => {
            sensorController.applyRemoteToggle(key, !!value);
        });
    }

    /**
     * Applies a toggle message received from the mobile client.
     * @param message - The incoming message payload.
     */
    handleToggleMessage(message: WireMessage | null | undefined) {
        if (!message || !message.key) {
            return;
        }

        // A phone driving no orbiter controls nothing — its sensor toggles included. This
        // used to fall straight through to the realm-wide controller, so pressing X with no deck lit
        // on the phone enabled the axis for every orbiter at once. Re-send the real state so the
        // phone's optimistic flip snaps back rather than lying about a switch it did not throw.
        const targets = this.getSensorTargets();
        if (!targets.length) {
            this.sendFullToggleStateDC();
            return;
        }

        const sensorController = this.phoneSensorController();
        if (!sensorController) {
            this.sendFullToggleStateDC(); // snap the phone's optimistic flip back
            return;
        }
        // The controller presses the switch of every one of these, so it has to know them before the
        // toggle lands.
        sensorController.setExternalTargetVoices(targets);

        // A press like any other — the player pressed it, just on their own phone rather than on
        // screen — on each of the phone's decks; the store announces it back to the phone. On a Moon or
        // Star dimension, that one; the store does not echo a remote press, so the phone is told the
        // result (a deck without the switch yet refuses it).
        const dimension = isBusDimensionId(message.dimension) ? message.dimension : null;
        // A Moon or Star switch only on the decks that have that dimension switched on.
        const decks = dimension ? targets.filter((id) => this.deckHasDimension(id, dimension)) : targets;
        sensorController.applyRemoteToggle(message.key, message.value, dimension as string | null, decks);
        if (dimension) this.sendToggleSnapshotForDimension(dimension);
    }

    /**
     * Checks whether an incoming message is intended for this desktop client.
     * @param message - The incoming message.
     * @returns True if the message should be handled by this instance.
     */
    isMessageTargetedToDesktop(message: { targetClientId?: string; }): boolean {
        if (!message || !message.targetClientId) {
            return true;
        }
        return message.targetClientId === this.clientId;
    }
}
