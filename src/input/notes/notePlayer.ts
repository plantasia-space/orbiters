/**
 * @file src/input/notes/notePlayer.ts
 * @description The realm's note router, wired to the voices: every note source plays through here.
 *
 * - **MIDI in** (`playMidi`): `MIDIController` hands over the notes, pitch bend and mod wheel no
 *   learned binding took. A MIDI note-off names only its channel and pitch, so each held key gets a
 *   note id here (per device), and the off ends the note by that id. Which dimensions hear it is
 *   their MIDI From (`noteInputs.ts`), matched on the device's name and the channel.
 * - **The instrument's surface** (Keys): subscribed below, as the Computer Keyboard input of its own
 *   Orbiter.
 * - **Capabilities** (`playNote`, `releaseNote`, `panicNotes`): `note.play`, `note.release` and
 *   `notes.panic` in the play registry.
 *
 * A device unplugged ends its notes (`releaseMidiDevice`). What the router does with a note, and
 * why an off goes where its on went, is in `noteRouter.ts`.
 */
import { createMidiNoteIds, decodeMidiMessage, MIDI_CC_MOD_WHEEL } from 'entangled-worlds-orbiters-shared/notes';
import { voiceRegistry } from '../../voice/VoiceRegistry';
import { resolveScopedContext, type ModeControllerLike } from '../source/ScopingResolver';
import { getNoteInput } from './noteInputs';
import { AUDITION_SOURCE, subscribeSurfaceExpression, subscribeSurfaceNotes } from '../surfaceNotes';
import { onNoteHoldsChanged, onNoteModuleExpression, onNoteTransportChanged } from '../../audio/notes/noteTargets';
import {
  createNoteRouter, type ExpressionChange, type NoteChange, type VoiceBeat, type NoteDestination, type NoteOrigin, type NoteRouter, type NoteTarget,
} from './noteRouter';
import { emitNoteChange } from './noteChanges';
import { createNoteMonitor, type MonitorDevice, type NoteMonitor } from './noteMonitor';

/** What the player reads of a voice's audio engine (`AudioEngineAdapter`). */
interface NoteEngine {
  noteTarget(dimensionId: string): NoteTarget | null;
  noteTargets(): NoteTarget[];
  headDimensions(): string[];
  noteClock(): number;
  noteHolds?(dimensionId: string): boolean;
  notesRunning?(): boolean;
  noteBeat?(): VoiceBeat;
}

interface NoteVoice {
  id: string;
  audioEngine?: NoteEngine | null;
  worldMode?: ModeControllerLike | null;
}

const registry = voiceRegistry as unknown as {
  activeId: string | null;
  get(id: string): NoteVoice | undefined;
  getActive(): NoteVoice | null;
  all(): readonly NoteVoice[];
};

const voiceOf = (id: string | null): NoteVoice | null => (id ? registry.get(id) ?? null : registry.getActive());
const engineOf = (id: string | null): NoteEngine | null => {
  const engine = voiceOf(id)?.audioEngine;
  return typeof engine?.noteTarget === 'function' ? engine : null;
};
const headsOf = (id: string | null) => engineOf(id)?.headDimensions() ?? [];

/** The voice's focused dimension, if it is one of its head dimensions (notes play nowhere else). */
function activeDimension(id: string | null): string | null {
  const voice = voiceOf(id);
  const active = voice ? resolveScopedContext({ modeController: voice.worldMode ?? null }).dimensionId : null;
  return active && headsOf(id).includes(active) ? active : null;
}

const now = () => engineOf(registry.activeId)?.noteClock() ?? registry.all().map((v) => v.audioEngine?.noteClock?.()).find(Number.isFinite) ?? 0;

/** The focused Orbiter's focused head dimension: where the MIDI learn header's Input and Channel act. */
export function focusedNoteDestination(): NoteDestination | null {
  const voice = registry.activeId;
  if (!engineOf(voice)) return null;
  const dimension = activeDimension(voice) ?? headsOf(voice)[0];
  return dimension ? { voice, dimension } : null;
}

/** One of the active voice's head dimensions as a destination (the Studio edits that voice); null when it plays no notes. */
export function noteDestinationAt(dimension: string): NoteDestination | null {
  const voice = registry.activeId;
  return engineOf(voice) && headsOf(voice).includes(dimension) ? { voice, dimension } : null;
}

let router: NoteRouter | null = null;

/** What a room adds to the router: where this player may play, and every note, to send it. */
export interface NoteRoomLink {
  allow(destination: NoteDestination, source: string): boolean;
  onChange(change: NoteChange): void;
  onExpression(change: ExpressionChange): void;
}

let roomLink: NoteRoomLink | null = null;
/** A room player's name by client id, as the room that bound the link knows them. */
let peerNameOf: ((clientId: string) => string | null) | null = null;

/**
 * A room joined: its link. Returns the unbind, scoped to this link, so a room torn down late can't
 * unplug the one that replaced it.
 */
export function setNoteRoomLink(link: NoteRoomLink, peerName?: (clientId: string) => string | null): () => void {
  roomLink = link;
  peerNameOf = peerName ?? null;
  return () => {
    if (roomLink !== link) return;
    roomLink = null;
    peerNameOf = null;
  };
}

// What the MIDI Monitor module shows. It keeps nothing until a Monitor is in a rack (`attach`), so a
// rack without one pays nothing.
const monitor: NoteMonitor = createNoteMonitor({
  deviceName: (source) => midiDeviceName(source),
  peerName: (clientId) => peerNameOf?.(clientId) ?? null,
});

/** The record behind every MIDI Monitor: notes from every source, controllers, bend and pressure. */
export const noteMonitor = (): NoteMonitor => monitor;

/**
 * Every MIDI message as it comes in, read before learn, mapping or any drop (the MIDI controller's
 * first line). Read-only: it returns nothing and changes nothing.
 */
export const monitorMidi = (status: number, data1: number, data2: number, device: MonitorDevice): void => {
  monitor.midi(status, data1, data2, device);
};

/** The realm's router (built on first use). */
export function noteRouter(): NoteRouter {
  if (!router) {
    router = createNoteRouter({
      focus: focusedNoteDestination,
      // Every voice with an engine: a dimension set to listen on its own plays in any Orbiter.
      voices: () => registry.all().map((v) => v.id).filter((id) => engineOf(id)),
      headDimensions: headsOf,
      activeDimension,
      noteInput: getNoteInput,
      target: ({ voice, dimension }) => engineOf(voice)?.noteTarget(dimension) ?? null,
      allTargets: () => registry.all().flatMap((v) => (typeof v.audioEngine?.noteTargets === 'function' ? v.audioEngine.noteTargets() : [])),
      now,
      allow: (destination, source) => roomLink?.allow(destination, source) ?? true,
      onChange: (change) => {
        roomLink?.onChange(change);
        monitor.change(change);
        emitNoteChange(change);
      },
      onExpression: (change) => roomLink?.onExpression(change),
      holds: ({ voice, dimension }) => engineOf(voice)?.noteHolds?.(dimension) ?? false,
      running: (voice) => engineOf(voice)?.notesRunning?.() ?? true,
      beat: (voice) => engineOf(voice)?.noteBeat?.() ?? null,
    });
  }
  return router;
}

// A generator's Hold: what it keeps follows its value, its bypass and the transport.
onNoteHoldsChanged(() => router?.refreshHolds());
// A note module's expression (Axis Notes' mod wheel and pressure) joins the wheels the router keeps there.
onNoteModuleExpression((engine, dimension, value) => {
  const voice = registry.all().find((v) => v.audioEngine === engine);
  if (voice) noteRouter().moduleExpression({ voice: voice.id, dimension }, value);
});

onNoteTransportChanged((engine, state) => {
  const voice = registry.all().find((v) => v.audioEngine === engine);
  // A voice already gone: whatever its heads held no longer holds anywhere.
  if (!voice) {
    router?.refreshHolds();
    return;
  }
  router?.transport(voice.id, state);
  // Single-orbiter notes name no voice: they are the active one's.
  if (registry.activeId === voice.id) router?.transport(null, state);
});

// ── MIDI in ─────────────────────────────────────────────────────────────────

/** The status byte of channel pressure (0xD0 … 0xDF): one value, in the first data byte. */
const MIDI_CHANNEL_PRESSURE = 0xd0;
const midiIds = createMidiNoteIds('midi');
export const midiSource = (deviceId: string | null | undefined) => `midi:${deviceId ?? 'unknown'}`;

// A device's name by its note source, for display: the source carries the port id, the name is what
// a person knows the keyboard by.
const deviceNames = new Map<string, string>();
export const midiDeviceName = (source: string): string | null => deviceNames.get(source) ?? null;

/** The MIDI input a message came in on: its port id (this machine's) and its name (what MIDI From saves). */
export interface MidiDevice {
  id: string | null | undefined;
  name: string | null | undefined;
}

/**
 * End a key this player is sounding, before anything else hears its off. A note-off must reach the
 * note it ends even if, while the key was down, learn mode armed a control or a binding for that
 * number arrived: either would otherwise take the off and leave the note ringing. True when it did.
 */
export function endHeldMidiNote(status: number, data1: number, data2: number, device: MidiDevice): boolean {
  const message = decodeMidiMessage(status, data1, data2);
  if (message?.kind !== 'off') return false;
  const id = midiIds.off(device.id ?? 'unknown', message.channel, message.pitch);
  if (!id) return false;
  noteRouter().noteOff({ id, time: 0 });
  return true;
}

/**
 * Play one MIDI message. Returns true when it was the player's (a note, pitch bend, the mod wheel,
 * channel pressure), false for what isn't (another CC, a key's own pressure…), which stays with the caller.
 */
export function playMidi(status: number, data1: number, data2: number, device: MidiDevice): boolean {
  // Channel pressure (one value for the whole keyboard) plays like a wheel: per device and channel.
  // A key's own pressure (0xA0) is not played: it would need a value per lane.
  if ((status & 0xf0) === MIDI_CHANNEL_PRESSURE) {
    const channel = status & 0x0f;
    noteRouter().expression(
      { pressure: (data1 & 0x7f) / 127, source: `${midiSource(device.id)}:${channel}` },
      { kind: 'midi', device: device.name ?? device.id ?? 'unknown', channel },
    );
    return true;
  }
  const message = decodeMidiMessage(status, data1, data2);
  if (!message) return false;
  const source = midiSource(device.id);
  if (device.name && deviceNames.get(source) !== device.name) deviceNames.set(source, device.name);
  const origin: NoteOrigin = { kind: 'midi', device: device.name ?? device.id ?? 'unknown', channel: message.channel };
  switch (message.kind) {
    case 'on': {
      const { id, replaced } = midiIds.on(device.id ?? 'unknown', message.channel, message.pitch);
      if (replaced) noteRouter().noteOff({ id: replaced, time: 0 });
      noteRouter().noteOn({ type: 'on', id, pitch: message.pitch, velocity: message.velocity, time: 0, source }, origin);
      return true;
    }
    case 'off':
      endHeldMidiNote(status, data1, data2, device);
      return true;
    // One wheel per device and channel: each channel may play its own dimensions.
    case 'bend':
      noteRouter().expression({ bend: message.value, source: `${source}:${message.channel}` }, origin);
      return true;
    case 'cc':
      if (message.controller !== MIDI_CC_MOD_WHEEL) return false;
      noteRouter().expression({ mod: message.value, source: `${source}:${message.channel}` }, origin);
      return true;
    default:
      return false;
  }
}

/** A MIDI device went away: every note it holds ends, and its bend springs back. */
export function releaseMidiDevice(deviceId: string | null | undefined): number {
  midiIds.releaseDevice(deviceId ?? 'unknown');
  return noteRouter().releaseSource(midiSource(deviceId));
}

// ── Capabilities ────────────────────────────────────────────────────────────

export const CAPABILITY_SOURCE = 'capability';
let nextCapabilityNote = 0;

export interface PlayNoteRequest {
  /** The voice; left out, the focused one. */
  voice?: string | null;
  /** The head dimension; left out, the voice's focused one. */
  dimension?: string;
  pitch: number;
  /** 0 … 1. */
  velocity: number;
  /** Seconds. Left out, the note holds until `releaseNote`. */
  duration?: number;
  /** An editor's preview (a kit's pad tapped on its screen): heard, never recorded by REC. */
  audition?: boolean;
}

const originOf = (request: Pick<PlayNoteRequest, 'voice' | 'dimension'>): NoteOrigin => {
  const origin: NoteOrigin = { kind: 'direct' };
  if (request.voice !== undefined) origin.voice = request.voice;
  if (request.dimension !== undefined) origin.dimension = request.dimension;
  return origin;
};

/** Where `playNote` would sound, or null when no instrument there plays notes. */
export function noteDestination(request: Pick<PlayNoteRequest, 'voice' | 'dimension'>): NoteDestination | null {
  return noteRouter().destinations(originOf(request))[0] ?? null;
}

/** Sound a note. Returns its id and where it went, or null when no instrument there plays notes. */
export function playNote(request: PlayNoteRequest): { id: string; voice: string | null; dimension: string } | null {
  nextCapabilityNote += 1;
  const id = `cap:${nextCapabilityNote}`;
  const [destination] = noteRouter().noteOn(
    { type: 'on', id, pitch: request.pitch, velocity: request.velocity, time: 0, source: request.audition ? AUDITION_SOURCE : CAPABILITY_SOURCE },
    originOf(request),
  );
  if (!destination) return null;
  // A known length: the off goes now, stamped for when it ends, and the worklet lands it on its frame.
  // The note stays held until then, so `releaseNote` can still end it sooner.
  if (request.duration !== undefined) noteRouter().noteOff({ id, time: now() + request.duration });
  return { id, ...destination };
}

/** End a note `playNote` started, now. False when it isn't sounding (it ended, or a panic ended it). */
export function releaseNote(id: string): boolean {
  return noteRouter().noteOff({ id, time: 0 });
}

/** Silence every note, from every source, in every Orbiter. */
export function panicNotes(): void {
  midiIds.releaseAll();
  noteRouter().panic();
}

// ── The instrument's surface ────────────────────────────────────────────────

subscribeSurfaceNotes((event) => {
  if (event.type === 'off') {
    noteRouter().noteOff({ id: event.id, time: event.time });
    return;
  }
  noteRouter().noteOn(
    { type: 'on', id: event.id, pitch: event.pitch, velocity: event.velocity, time: event.time, source: event.source, tune: event.tune },
    { kind: 'keyboard', voice: event.voiceId },
  );
});

subscribeSurfaceExpression((event) => {
  noteRouter().expression({ bend: event.bend, mod: event.mod, source: `surface:${event.voiceId ?? ''}` }, { kind: 'keyboard', voice: event.voiceId });
});
