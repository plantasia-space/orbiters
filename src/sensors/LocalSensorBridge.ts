import {
  getLocalSensorChannelName,
  getLocalSensorInstanceId,
  getLocalSensorSessionKey,
} from './localSensorIdentity';

/** A sensor frame: the three orientation angles. */
export interface SensorFramePayload { alpha: number; beta: number; gamma: number }
/** Who sent a frame or a control message, and when. */
export interface SensorMessageMeta { sourceId: string; ownerInstanceId: string; timestamp: number }
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- control messages are free-form objects; each reader checks its fields
type ControlMessage = Record<string, any>;
type FrameCallback = (payload: SensorFramePayload, meta: SensorMessageMeta) => void;
type ControlCallback = (message: ControlMessage, meta: SensorMessageMeta) => void;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a channel message from another tab; checked before use
type BridgeMessage = Record<string, any>;

export class LocalSensorBridge {
  #instanceId: string;
  #sessionKey: string;
  #channelName: string;
  #channel: BroadcastChannel | null = null;
  #connected = false;
  #frameSubscriptions = new Map<string, Set<FrameCallback>>();
  #controlSubscriptions = new Map<string, Set<ControlCallback>>();

  constructor({
    instanceId = getLocalSensorInstanceId(),
    sessionKey = getLocalSensorSessionKey(),
  } = {}) {
    this.#instanceId = instanceId;
    this.#sessionKey = sessionKey;
    this.#channelName = getLocalSensorChannelName(sessionKey);
  }

  get instanceId() {
    return this.#instanceId;
  }

  get sessionKey() {
    return this.#sessionKey;
  }

  get isSupported() {
    return typeof BroadcastChannel !== 'undefined';
  }

  connect() {
    if (this.#connected) return this.isSupported;
    if (!this.isSupported) return false;
    this.#channel = new BroadcastChannel(this.#channelName);
    this.#channel.onmessage = (event: MessageEvent) => this.#onMessage(event?.data);
    this.#connected = true;
    return true;
  }

  destroy() {
    this.#frameSubscriptions.clear();
    this.#controlSubscriptions.clear();
    this.#channel?.close();
    this.#channel = null;
    this.#connected = false;
  }

  publishFrame(sourceId: string | null | undefined, payload: { alpha?: unknown; beta?: unknown; gamma?: unknown; [key: string]: unknown } | null | undefined) {
    if (!sourceId || !payload || typeof payload !== 'object') return false;
    return this.#broadcast({
      type: 'sensor:frame',
      sourceId,
      instanceId: this.#instanceId,
      ts: Date.now(),
      payload: {
        alpha: typeof payload.alpha === 'number' ? payload.alpha : 0,
        beta: typeof payload.beta === 'number' ? payload.beta : 0,
        gamma: typeof payload.gamma === 'number' ? payload.gamma : 0,
      },
    });
  }

  subscribe(sourceId: string, callback: FrameCallback) {
    if (!sourceId || typeof callback !== 'function') {
      return () => {};
    }

    let callbacks = this.#frameSubscriptions.get(sourceId);
    if (!callbacks) {
      callbacks = new Set();
      this.#frameSubscriptions.set(sourceId, callbacks);
    }
    callbacks.add(callback);

    this.#broadcast({
      type: 'sensor:subscribe',
      sourceId,
      instanceId: this.#instanceId,
    });

    return () => this.unsubscribe(sourceId, callback);
  }

  unsubscribe(sourceId: string, callback?: FrameCallback) {
    if (!sourceId) return;
    const callbacks = this.#frameSubscriptions.get(sourceId);
    if (!callbacks) return;

    if (typeof callback === 'function') {
      callbacks.delete(callback);
    } else {
      callbacks.clear();
    }

    if (callbacks.size === 0) {
      this.#frameSubscriptions.delete(sourceId);
      this.#broadcast({
        type: 'sensor:unsubscribe',
        sourceId,
        instanceId: this.#instanceId,
      });
    }
  }

  publishControl(sourceId: string, message: ControlMessage | null | undefined) {
    if (!sourceId || !message || typeof message !== 'object') return false;
    return this.#broadcast({
      type: 'sensor:control',
      sourceId,
      instanceId: this.#instanceId,
      ts: Date.now(),
      message,
    });
  }

  subscribeControls(sourceId: string, callback: ControlCallback) {
    if (!sourceId || typeof callback !== 'function') {
      return () => {};
    }

    let callbacks = this.#controlSubscriptions.get(sourceId);
    if (!callbacks) {
      callbacks = new Set();
      this.#controlSubscriptions.set(sourceId, callbacks);
    }
    callbacks.add(callback);

    return () => this.unsubscribeControls(sourceId, callback);
  }

  unsubscribeControls(sourceId: string, callback?: ControlCallback) {
    if (!sourceId) return;
    const callbacks = this.#controlSubscriptions.get(sourceId);
    if (!callbacks) return;

    if (typeof callback === 'function') {
      callbacks.delete(callback);
    } else {
      callbacks.clear();
    }

    if (callbacks.size === 0) {
      this.#controlSubscriptions.delete(sourceId);
    }
  }

  #broadcast(message: BridgeMessage) {
    try {
      this.#channel?.postMessage(message);
      return true;
    } catch (_) {
      return false;
    }
  }

  #onMessage(message: BridgeMessage | null | undefined) {
    if (!message || typeof message !== 'object') return;
    if (!message.sourceId || message.instanceId === this.#instanceId) return;

    if (message.type === 'sensor:frame') {
      const callbacks = this.#frameSubscriptions.get(message.sourceId);
      if (!callbacks || callbacks.size === 0) return;

      callbacks.forEach((callback) => {
        try {
          callback(message.payload, {
            sourceId: message.sourceId,
            ownerInstanceId: message.instanceId,
            timestamp: Number(message.ts) || Date.now(),
          });
        } catch (_) {
          // Ignore subscriber failures.
        }
      });
      return;
    }

    if (message.type === 'sensor:control') {
      const callbacks = this.#controlSubscriptions.get(message.sourceId);
      if (!callbacks || callbacks.size === 0) return;

      callbacks.forEach((callback) => {
        try {
          callback(message.message, {
            sourceId: message.sourceId,
            ownerInstanceId: message.instanceId,
            timestamp: Number(message.ts) || Date.now(),
          });
        } catch (_) {
          // Ignore subscriber failures.
        }
      });
    }
  }
}
