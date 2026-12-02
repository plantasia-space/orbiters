/**
 * @file src/input/midi/MidiConnectionManager.ts
 * @description Wraps the Web MIDI API to track available inputs/outputs, normalizes events,
 * and exposes subscribe/disconnect helpers for the higher-level MIDI controller layer.
 */
/** A message from an input, normalized. */
export interface MidiMessagePayload {
  rawEvent: MIDIMessageEvent | undefined;
  sourceId: string | null;
  channel: number;
  type: string;
  data: { status: number; data1: number; data2: number; bytes: number[] };
  input: { id: string | null; name: string | null; manufacturer: string | null };
  timestamp: number;
}

/** A port coming or going. */
export interface MidiPortStatePayload {
  id: string | null;
  type: MIDIPortType | null;
  state: MIDIPortDeviceState | null;
  connection: MIDIPortConnectionState | null;
  name: string | null;
  manufacturer: string | null;
  rawEvent: MIDIConnectionEvent | undefined;
}

/** A port, as the connected lists show it. */
export interface MidiPortInfo {
  id: string;
  name: string | null;
  manufacturer: string | null;
  state: string | null;
  connection: string | null;
  type: string | null;
}

type MessageHandler = (payload: MidiMessagePayload) => void;
type StateHandler = (payload: MidiPortStatePayload, event: MIDIConnectionEvent | undefined) => void;

const MIDI_MESSAGE_TYPES: Record<number, string> = {
  0x80: 'noteOff',
  0x90: 'noteOn',
  0xA0: 'aftertouch',
  0xB0: 'cc',
  0xC0: 'programChange',
  0xD0: 'channelPressure',
  0xE0: 'pitchBend',
};

/** How long a message sent out counts as ours if it comes straight back in. */
const ECHO_WINDOW_MS = 100;

function getTimestamp(event?: { timeStamp?: unknown } | null): number {
  if (event && typeof event.timeStamp === 'number') {
    return event.timeStamp;
  }
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

export class MidiConnectionManager {
  midiAccess: MIDIAccess | null = null;
  private _accessPromise: Promise<MIDIAccess> | null = null;
  private readonly _inputHandlers = new Map<MIDIInput, (event: MIDIMessageEvent) => void>();
  private readonly _messageHandlers = new Set<MessageHandler>();
  private readonly _stateHandlers = new Set<StateHandler>();
  private _connectedInputs: MidiPortInfo[] = [];
  private _connectedOutputs: MidiPortInfo[] = [];
  /**
   * What this page sent out lately, by message: a setup that routes MIDI out back in (a DAW, a
   * virtual bus) would otherwise hand feedback back as input, and an encoder would read its own
   * ring's position as a turn.
   */
  private readonly _sentRecently = new Map<string, number>();

  /**
   * Ensure Web MIDI access is available and wire up listeners.
   *
   * Callers that arrive while a request is still open share it: access is opened at load on a
   * browser that already granted MIDI, and a player can press for learn mode before that settles.
   * Two requests would each wire their own listeners onto the same ports. A failed request is not
   * kept, so the next press can try again.
   */
  ensureAccess(): Promise<MIDIAccess> {
    if (this.midiAccess) {
      return Promise.resolve(this.midiAccess);
    }
    if (!this._accessPromise) {
      this._accessPromise = this._requestAccess().finally(() => {
        this._accessPromise = null;
      });
    }
    return this._accessPromise;
  }

  private async _requestAccess(): Promise<MIDIAccess> {
    if (typeof navigator === 'undefined' || !navigator.requestMIDIAccess) {
      throw new Error('Web MIDI API not supported');
    }

    const midiAccess = await navigator.requestMIDIAccess({ sysex: false });
    this.midiAccess = midiAccess;
    midiAccess.onstatechange = this._handleStateChange;
    this._syncPorts();
    this._bindInputs();
    return midiAccess;
  }

  /**
   * Register a MIDI message handler. Returns an unsubscribe.
   */
  onMessage(handler: MessageHandler): () => void {
    if (typeof handler !== 'function') {
      return () => {};
    }
    this._messageHandlers.add(handler);
    return () => {
      this._messageHandlers.delete(handler);
    };
  }

  /**
   * Register for state change notifications. Returns an unsubscribe.
   */
  onStateChange(handler: StateHandler): () => void {
    if (typeof handler !== 'function') {
      return () => {};
    }
    this._stateHandlers.add(handler);
    return () => {
      this._stateHandlers.delete(handler);
    };
  }

  getConnectedInputs(): MidiPortInfo[] {
    return [...this._connectedInputs];
  }

  getConnectedOutputs(): MidiPortInfo[] {
    return [...this._connectedOutputs];
  }

  /**
   * Send messages (each a full MIDI message's bytes) to one output, or to every output when none is
   * named. The messages of one call go out in order, so a 14-bit pair or an NRPN arrives whole.
   * Returns whether any output took them.
   */
  send({ outputId = null, messages }: { outputId?: string | null; messages: number[][] }): boolean {
    if (!this.midiAccess) {
      console.warn('[MidiConnectionManager] Cannot send: MIDI access not available.');
      return false;
    }
    const outputs = Array.from(this.midiAccess.outputs.values());
    const targets = outputId ? outputs.filter((out) => out?.id === outputId) : outputs;
    let sent = false;
    const until = getTimestamp() + ECHO_WINDOW_MS;
    messages.forEach((message) => this._sentRecently.set(message.join(','), until));
    targets.forEach((output) => {
      try {
        messages.forEach((message) => output?.send?.(message));
        sent = true;
      } catch (error) {
        console.warn('[MidiConnectionManager] Failed to send MIDI:', error);
      }
    });
    return sent;
  }

  dispose(): void {
    this._messageHandlers.clear();
    this._stateHandlers.clear();
    if (this.midiAccess) {
      this.midiAccess.onstatechange = null;
    }
    this._inputHandlers.forEach((handler, input) => {
      if (input && input.onmidimessage === handler) {
        input.onmidimessage = null;
      }
    });
    this._inputHandlers.clear();
    this.midiAccess = null;
  }

  private readonly _handleStateChange = (event: MIDIConnectionEvent): void => {
    this._syncPorts();
    this._bindInputs();
    const payload = this._buildStatePayload(event);
    this._stateHandlers.forEach((handler) => {
      try {
        handler(payload, event);
      } catch (error) {
        console.warn('[MidiConnectionManager] State handler failed:', error);
      }
    });
  };

  private _bindInputs(): void {
    if (!this.midiAccess) {
      return;
    }
    const seen = new Set<string>();
    for (const input of this.midiAccess.inputs.values()) {
      if (!input) {
        continue;
      }
      seen.add(input.id);
      if (this._inputHandlers.has(input)) {
        continue;
      }
      const handler = (event: MIDIMessageEvent) => this._emitMessage(input, event);
      input.onmidimessage = handler;
      this._inputHandlers.set(input, handler);
    }

    // Clean up detached inputs
    this._inputHandlers.forEach((handler, input) => {
      if (!seen.has(input.id)) {
        if (input.onmidimessage === handler) {
          input.onmidimessage = null;
        }
        this._inputHandlers.delete(input);
      }
    });
  }

  private _syncPorts(): void {
    if (!this.midiAccess) {
      this._connectedInputs = [];
      this._connectedOutputs = [];
      return;
    }
    this._connectedInputs = this._collectPortInfo(this.midiAccess.inputs);
    this._connectedOutputs = this._collectPortInfo(this.midiAccess.outputs);
  }

  private _collectPortInfo(collection: MIDIInputMap | MIDIOutputMap | null | undefined): MidiPortInfo[] {
    const result: MidiPortInfo[] = [];
    if (!collection || typeof collection.values !== 'function') {
      return result;
    }
    for (const port of collection.values()) {
      if (!port) continue;
      result.push({
        id: port.id,
        name: port.name || null,
        manufacturer: port.manufacturer || null,
        state: port.state || null,
        connection: port.connection || null,
        type: port.type || null,
      });
    }
    return result;
  }

  /** Whether `bytes` is a message this page just sent, come back in (consumed once). */
  private _isEcho(bytes: number[]): boolean {
    if (!this._sentRecently.size) return false;
    const now = getTimestamp();
    for (const [key, until] of this._sentRecently) if (until < now) this._sentRecently.delete(key);
    const key = bytes.join(',');
    if (!this._sentRecently.has(key)) return false;
    this._sentRecently.delete(key);
    return true;
  }

  _emitMessage(input: MIDIInput | null | undefined, event: MIDIMessageEvent | undefined): void {
    const payload = this._normalizeMessage(input, event);
    if (this._isEcho(payload.data.bytes)) {
      return;
    }
    this._messageHandlers.forEach((handler) => {
      try {
        handler(payload);
      } catch (error) {
        console.warn('[MidiConnectionManager] Message handler failed:', error);
      }
    });
  }

  private _normalizeMessage(input: MIDIInput | null | undefined, event: MIDIMessageEvent | undefined): MidiMessagePayload {
    const raw: unknown = event?.data;
    const data: number[] = Array.isArray(raw) ? raw : Array.from((raw as Uint8Array | null | undefined) ?? []);
    const target = event?.target as MIDIInput | null | undefined;
    const [status = 0, data1 = 0, data2 = 0] = data;
    const channel = status & 0x0f;
    const typeByte = status & 0xf0;
    const type = MIDI_MESSAGE_TYPES[typeByte] || 'unknown';

    return {
      rawEvent: event,
      sourceId: input?.id || target?.id || null,
      channel,
      type,
      data: {
        status,
        data1,
        data2,
        bytes: data,
      },
      input: {
        id: input?.id || null,
        name: input?.name || target?.name || null,
        manufacturer: input?.manufacturer || target?.manufacturer || null,
      },
      timestamp: getTimestamp(event),
    };
  }

  private _buildStatePayload(event: MIDIConnectionEvent | undefined): MidiPortStatePayload {
    const port = event?.port;
    if (!port) {
      return {
        id: null,
        type: null,
        state: null,
        connection: null,
        name: null,
        manufacturer: null,
        rawEvent: event,
      };
    }
    return {
      id: port.id,
      type: port.type,
      state: port.state,
      connection: port.connection,
      name: port.name || null,
      manufacturer: port.manufacturer || null,
      rawEvent: event,
    };
  }
}
