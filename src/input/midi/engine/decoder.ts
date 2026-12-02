/**
 * @file src/input/midi/engine/decoder.ts
 * @description Reads MIDI 1.0 channel messages into control events at each control's real resolution.
 *
 * One message can move more than one control, and every reading is reported; the bindings decide which
 * one is theirs:
 *
 * - Every Control Change is a 7-bit `cc`.
 * - CC 0–31 with its partner 32 higher is also a 14-bit `cc14`. The coarse half (MSB) comes first and
 *   the fine half (LSB) after it. As MIDI 1.0 specifies, a coarse half clears the fine half: it is
 *   reported at once as the coarse step, and again, exact, when the fine half lands. So a controller
 *   that sends a coarse half alone (allowed, when the fine half did not change) still moves. A control
 *   that has never sent a fine half reads at 7 bits from its coarse half, so its top step is 1.
 * - CC 99/98 select an NRPN parameter, and CC 6/38 (data entry) carry its value the same way, coarse
 *   then fine. CC 96/97 step it by one. CC 101/100 select a Registered parameter instead (bend range and
 *   the like); those are read so their data entry is never taken for an NRPN, and reported to no one.
 * - Note on and off (a note on at velocity 0 is an off).
 *
 * The state is per port and channel: two controllers, or two channels of one, never mix their halves.
 * Pure apart from that state: no clock, no ports, no engine.
 */
import type { MidiControlEvent } from './binding';

const NOTE_OFF = 0x80;
const NOTE_ON = 0x90;
const CONTROL_CHANGE = 0xb0;

const CC_DATA_MSB = 6;
const CC_DATA_LSB = 38;
const CC_DATA_INCREMENT = 96;
const CC_DATA_DECREMENT = 97;
const CC_NRPN_LSB = 98;
const CC_NRPN_MSB = 99;
const CC_RPN_LSB = 100;
const CC_RPN_MSB = 101;
const PAIR_OFFSET = 32;
const PAIR_COUNT = 32;
const FULL_14 = 16383;

interface ChannelState {
  /** The coarse half last received on CC 0–31, per controller. */
  msb: Int16Array;
  /** Whether a controller has ever sent its fine half: from then on it reads at 14 bits. */
  fine: Uint8Array;
  /** Which parameter data entry speaks to: an NRPN, an RPN, or none. */
  select: 'nrpn' | 'rpn' | null;
  nrpnMsb: number;
  nrpnLsb: number;
  dataMsb: number;
  /** The last 14-bit value of each NRPN parameter, for the increment and decrement. */
  nrpnValues: Map<number, number>;
  /** NRPN parameters that have sent a fine half of their data. */
  nrpnFine: Set<number>;
}

const createChannelState = (): ChannelState => ({
  msb: new Int16Array(PAIR_COUNT).fill(-1),
  fine: new Uint8Array(PAIR_COUNT),
  select: null,
  nrpnMsb: -1,
  nrpnLsb: -1,
  dataMsb: -1,
  nrpnValues: new Map(),
  nrpnFine: new Set(),
});

const control = (type: MidiControlEvent['type'], channel: number, number: number, value: number): MidiControlEvent => ({
  type,
  channel,
  number,
  value,
  midiValue: Math.round(value * 127),
});

export class MidiDecoder {
  #state = new Map<string, ChannelState>();

  /** Read one message from `source` (a port id). Returns the controls it moved, none for anything else. */
  decode(source: string, status: number, data1: number, data2: number): MidiControlEvent[] {
    const kind = status & 0xf0;
    const channel = status & 0x0f;
    if (kind === NOTE_ON || kind === NOTE_OFF) {
      const velocity = kind === NOTE_ON ? data2 & 0x7f : 0;
      return [{ type: 'note', channel, number: data1 & 0x7f, value: velocity > 0 ? 1 : 0, midiValue: velocity > 0 ? 127 : 0, velocity }];
    }
    if (kind !== CONTROL_CHANGE) return [];
    const cc = data1 & 0x7f;
    const value = data2 & 0x7f;
    const events: MidiControlEvent[] = [control('cc', channel, cc, value / 127)];
    const state = this.#channel(source, channel);

    if (cc < PAIR_COUNT) {
      state.msb[cc] = value;
      events.push(control('cc14', channel, cc, state.fine[cc] ? (value << 7) / FULL_14 : value / 127));
    } else if (cc < PAIR_COUNT + PAIR_OFFSET) {
      const coarse = cc - PAIR_OFFSET;
      state.fine[coarse] = 1;
      if (state.msb[coarse] >= 0) events.push(control('cc14', channel, coarse, ((state.msb[coarse] << 7) | value) / FULL_14));
    }

    const nrpn = this.#readParameter(state, cc, value);
    if (nrpn) events.push(control('nrpn', channel, nrpn.number, nrpn.value));
    return events;
  }

  /** Forget a port's state (it was unplugged). */
  release(source: string): void {
    for (const key of this.#state.keys()) if (key.startsWith(`${source}\u0000`)) this.#state.delete(key);
  }

  #channel(source: string, channel: number): ChannelState {
    const key = `${source}\u0000${channel}`;
    let state = this.#state.get(key);
    if (!state) {
      state = createChannelState();
      this.#state.set(key, state);
    }
    return state;
  }

  /** The NRPN reading this CC completes, if any. */
  #readParameter(state: ChannelState, cc: number, value: number): { number: number; value: number } | null {
    switch (cc) {
      case CC_NRPN_MSB:
        state.select = 'nrpn';
        state.nrpnMsb = value;
        state.dataMsb = -1;
        return null;
      case CC_NRPN_LSB:
        state.select = 'nrpn';
        state.nrpnLsb = value;
        state.dataMsb = -1;
        return null;
      case CC_RPN_MSB:
      case CC_RPN_LSB:
        state.select = 'rpn';
        state.dataMsb = -1;
        return null;
    }
    if (state.select !== 'nrpn' || state.nrpnMsb < 0 || state.nrpnLsb < 0) return null;
    const number = (state.nrpnMsb << 7) | state.nrpnLsb;
    // MSB and LSB both 127 is the "null" parameter: data entry goes nowhere.
    if (number === FULL_14) return null;
    switch (cc) {
      case CC_DATA_MSB: {
        state.dataMsb = value;
        state.nrpnValues.set(number, value << 7);
        return { number, value: state.nrpnFine.has(number) ? (value << 7) / FULL_14 : value / 127 };
      }
      case CC_DATA_LSB: {
        if (state.dataMsb < 0) return null;
        state.nrpnFine.add(number);
        const full = (state.dataMsb << 7) | value;
        state.nrpnValues.set(number, full);
        return { number, value: full / FULL_14 };
      }
      case CC_DATA_INCREMENT:
      case CC_DATA_DECREMENT: {
        const step = cc === CC_DATA_INCREMENT ? 1 : -1;
        const full = Math.min(FULL_14, Math.max(0, (state.nrpnValues.get(number) ?? 0) + step));
        state.nrpnValues.set(number, full);
        return { number, value: full / FULL_14 };
      }
      default:
        return null;
    }
  }
}
