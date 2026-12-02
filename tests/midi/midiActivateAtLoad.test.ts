// @vitest-environment jsdom
/**
 * A controller that is already plugged in has to work the moment the orbiter loads — without the
 * player first going into learn mode and back out to open the MIDI ports.
 *
 * But only where the browser has already granted MIDI. Asking for access anywhere else would put a
 * permission prompt in front of a phone or a first-time visitor who never asked for MIDI at all.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
vi.mock('../../src/config/Constants', async (actual) => ({
  ...(await actual()),
  MIDI_SUPPORTED: true,
}));
import { MidiConnectionManager } from '../../src/input/midi/MidiConnectionManager';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

describe('a press for learn mode while the load-time request is still open', () => {
  afterEach(() => {
    delete (navigator as { requestMIDIAccess?: unknown }).requestMIDIAccess;
  });

  it('shares the one request instead of opening a second', async () => {
    let resolveAccess: Loose;
    const access = { inputs: new Map<Loose, Loose>(), outputs: new Map<Loose, Loose>() };
    const requestMIDIAccess = vi.fn(() => new Promise((resolve) => { resolveAccess = resolve; }));
    Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: requestMIDIAccess });

    const manager = new MidiConnectionManager();
    const atLoad = manager.ensureAccess();
    const byPress = manager.ensureAccess();
    resolveAccess!(access);

    await expect(Promise.all([atLoad, byPress])).resolves.toEqual([access, access]);
    expect(requestMIDIAccess).toHaveBeenCalledTimes(1);
  });

  it('lets the next press try again after a request fails', async () => {
    const requestMIDIAccess = vi.fn()
      .mockRejectedValueOnce(new Error('blocked'))
      .mockResolvedValueOnce({ inputs: new Map<Loose, Loose>(), outputs: new Map<Loose, Loose>() });
    Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: requestMIDIAccess });

    const manager = new MidiConnectionManager();
    await expect(manager.ensureAccess()).rejects.toThrow('blocked');
    await expect(manager.ensureAccess()).resolves.toBeTruthy();
    expect(requestMIDIAccess).toHaveBeenCalledTimes(2);
  });
});
