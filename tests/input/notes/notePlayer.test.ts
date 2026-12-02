// @vitest-environment jsdom
/**
 * The note player, wired to real voices: MIDI bytes and the surface's keys reach the focused
 * Orbiter's focused head dimension, an off follows its on after the focus moves, and an unplugged
 * device or a panic leaves nothing sounding.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const DEV = { id: 'dev', name: 'Keystep' };
const OTHER = { id: 'other', name: 'Pads' };

async function load() {
  vi.resetModules();
  const player = await import('../../../src/input/notes/notePlayer');
  const { voiceRegistry } = await import('../../../src/voice/VoiceRegistry');
  const { emitSurfaceNote, emitSurfaceExpression } = await import('../../../src/input/surfaceNotes');
  const port = () => ({ noteOn: vi.fn(), noteOff: vi.fn(), allNotesOff: vi.fn(), setExpression: vi.fn() });
  const worldMode = { dimension: 'EW::I', getActiveDimensionId() { return this.dimension; } };
  const ports: Record<string, ReturnType<typeof port>> = { 'EW::I': port(), 'EW::II': port(), 'EW::III': port() };
  voiceRegistry.register('A', {
    id: 'A',
    worldMode,
    audioEngine: {
      noteTarget: (d: string) => ports[d] ?? null,
      noteTargets: () => Object.values(ports),
      headDimensions: () => Object.keys(ports),
      noteClock: () => 3,
    },
  });
  return { ...player, worldMode, ports, emitSurfaceNote, emitSurfaceExpression };
}

describe('the note player', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('plays a MIDI note in the focused dimension and ends it there after the focus moved', async () => {
    const { playMidi, ports, worldMode } = await load();
    playMidi(0x90, 60, 127, DEV);
    expect(ports['EW::I'].noteOn).toHaveBeenCalledWith(expect.objectContaining({ pitch: 60, velocity: 1, source: 'midi:dev' }));
    const { id } = ports['EW::I'].noteOn.mock.calls[0][0];
    worldMode.dimension = 'EW::II';
    playMidi(0x90, 60, 0, DEV); // a note-on at velocity 0 is the off
    expect(ports['EW::I'].noteOff).toHaveBeenCalledWith({ id, time: 0 });
    expect(ports['EW::II'].noteOff).not.toHaveBeenCalled();
  });

  it('plays a dimension whose MIDI From names the device and channel, focused or not', async () => {
    const { playMidi, ports } = await load();
    const { installNoteInputStore } = await import('../../../src/input/notes/noteInputs');
    const { DEFAULT_NOTE_INPUT, deviceInput } = await import('../../../src/input/notes/noteRouter');
    installNoteInputStore({
      read: ({ dimension }) => (dimension === 'EW::III' ? { input: deviceInput('Keystep'), channel: 1 } : DEFAULT_NOTE_INPUT),
      write: () => {},
      devices: () => [],
      subscribe: () => () => {},
    });
    playMidi(0x91, 62, 100, DEV);
    playMidi(0x91, 64, 100, OTHER);
    expect(ports['EW::III'].noteOn).toHaveBeenCalledWith(expect.objectContaining({ pitch: 62 }));
    expect(ports['EW::III'].noteOn).not.toHaveBeenCalledWith(expect.objectContaining({ pitch: 64 }));
    // The focused dimension (All Ins) hears both.
    expect(ports['EW::I'].noteOn).toHaveBeenCalledTimes(2);
  });

  it('ends every note of a device that goes away', async () => {
    const { playMidi, releaseMidiDevice, ports } = await load();
    playMidi(0x90, 60, 100, DEV);
    playMidi(0x90, 64, 100, DEV);
    playMidi(0x90, 67, 100, OTHER);
    expect(releaseMidiDevice('dev')).toBe(2);
    expect(ports['EW::I'].noteOff).toHaveBeenCalledTimes(2);
    // Its keys forget they were down: a late off from it plays nothing.
    playMidi(0x80, 60, 0, DEV);
    expect(ports['EW::I'].noteOff).toHaveBeenCalledTimes(2);
  });

  it('bends in semitones, and the mod wheel rides along', async () => {
    const { playMidi, ports } = await load();
    playMidi(0xe0, 0x7f, 0x7f, DEV);
    playMidi(0xb0, 1, 127, DEV);
    expect(ports['EW::I'].setExpression).toHaveBeenLastCalledWith({ bend: 2, mod: 1, pressure: 0 });
  });

  it('plays channel pressure, and leaves a key’s own pressure to the caller', async () => {
    const { playMidi, ports } = await load();
    expect(playMidi(0xd0, 127, 0, DEV)).toBe(true);
    expect(ports['EW::I'].setExpression).toHaveBeenLastCalledWith({ bend: 0, mod: 0, pressure: 1 });
    expect(playMidi(0xa0, 60, 100, DEV)).toBe(false);
  });

  it('plays the surface’s keys and ends them by their id', async () => {
    const { emitSurfaceNote, emitSurfaceExpression, ports } = await load();
    emitSurfaceNote({ type: 'on', id: 'kb1', pitch: 48, velocity: 0.5, time: 0, source: 'keyboard', voiceId: 'A' });
    emitSurfaceNote({ type: 'off', id: 'kb1', pitch: 48, velocity: 0, time: 0, source: 'keyboard', voiceId: 'A' });
    emitSurfaceExpression({ mod: 0.5, voiceId: 'A' });
    expect(ports['EW::I'].noteOn).toHaveBeenCalledWith(expect.objectContaining({ id: 'kb1', pitch: 48 }));
    expect(ports['EW::I'].noteOff).toHaveBeenCalledWith({ id: 'kb1', time: 0 });
    expect(ports['EW::I'].setExpression).toHaveBeenLastCalledWith({ bend: 0, mod: 0.5, pressure: 0 });
  });

  it('ends a held key before learn mode or a new binding can take its off', async () => {
    const { playMidi, endHeldMidiNote, ports } = await load();
    playMidi(0x90, 60, 100, DEV);
    expect(endHeldMidiNote(0x80, 60, 0, DEV)).toBe(true);
    expect(ports['EW::I'].noteOff).toHaveBeenCalledTimes(1);
    // Not held (any more): the off belongs to whoever else wants it.
    expect(endHeldMidiNote(0x80, 60, 0, DEV)).toBe(false);
    expect(endHeldMidiNote(0x90, 60, 100, DEV)).toBe(false);
  });

  it('panics: every port releases, and a held MIDI key’s late off plays nothing', async () => {
    const { playMidi, panicNotes, ports } = await load();
    playMidi(0x90, 60, 100, DEV);
    panicNotes();
    Object.values(ports).forEach((p) => expect(p.allNotesOff).toHaveBeenCalledOnce());
    playMidi(0x80, 60, 0, DEV);
    expect(ports['EW::I'].noteOff).not.toHaveBeenCalled();
  });
});
