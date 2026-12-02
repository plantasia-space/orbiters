/**
 * The MIDI Monitor's display model, pure: what its two screens say of the notes and messages that
 * reach it. Nothing here changes a message. SPEC: ps-fe/planning/audio-modules/midi-effects/midiMonitor/SPEC.md.
 */
import type { MessageTap, NoteTap, PanelContext } from '../../../schema';
import { noteName, pitchClassName } from '../../../../notes/noteNames';

const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** A velocity as shown: 1 … 127. */
export const velocityText = (v: number) => String(clamp(Math.round(v), 1, 127));
/** A bend or any signed share as "+25 %", "−100 %", "0 %". */
export const percentText = (v: number) => {
  const whole = Math.round(v * 100);
  return `${whole > 0 ? '+' : whole < 0 ? '−' : ''}${Math.abs(whole)} %`;
};

/** Controller names a player knows by name; any other is "CC 23". */
const CC_NAMES: Readonly<Record<number, string>> = Object.freeze({
  0: 'Bank select', 1: 'Mod wheel', 2: 'Breath', 4: 'Foot', 5: 'Glide time', 7: 'Volume', 10: 'Pan', 11: 'Expression',
  64: 'Sustain', 65: 'Glide', 66: 'Sostenuto', 67: 'Soft pedal', 71: 'Resonance', 72: 'Release', 73: 'Attack', 74: 'Cutoff',
  91: 'Reverb', 93: 'Chorus', 120: 'All sound off', 121: 'Reset controllers', 123: 'All notes off',
});
/** "1 Mod wheel", "64 Sustain", "CC 23". */
export const ccName = (n: number): string => (CC_NAMES[n] ? `${n} ${CC_NAMES[n]}` : `CC ${n}`);

/** "KeyStep 37", "Keys", "Capability", "Room · Sam", "Chord", "Clip"; "—" when nothing says where it came from. */
export function sourceText(src: MessageTap['src']): string {
  if (!src) return '—';
  switch (src.kind) {
    case 'device': return src.name || 'MIDI device';
    case 'keys': return 'Keys';
    case 'capability': return 'Capability';
    case 'module': return src.name || 'Module';
    case 'clip': return 'Clip';
    default: return `Room · ${src.name || 'player'}`;
  }
}

/** Two notes: the interval from the lower one, by semitones (mod 12). */
const INTERVALS = ['Same note', 'Minor 2nd', 'Major 2nd', 'Minor 3rd', 'Major 3rd', 'Perfect 4th', 'Tritone', 'Perfect 5th', 'Minor 6th', 'Major 6th', 'Minor 7th', 'Major 7th'];
/** Three or more: [name, the pitch classes above the root]. Table order breaks a tie (C6 and A min7 are one set: the bass decides first). */
const CHORDS: readonly (readonly [string, readonly number[]])[] = [
  ['maj', [0, 4, 7]], ['min', [0, 3, 7]], ['dim', [0, 3, 6]], ['aug', [0, 4, 8]], ['sus2', [0, 2, 7]], ['sus4', [0, 5, 7]],
  ['maj7', [0, 4, 7, 11]], ['7', [0, 4, 7, 10]], ['min7', [0, 3, 7, 10]], ['min maj7', [0, 3, 7, 11]], ['dim7', [0, 3, 6, 9]], ['min7♭5', [0, 3, 6, 10]],
  ['6', [0, 4, 7, 9]], ['min6', [0, 3, 7, 9]], ['add9', [0, 2, 4, 7]], ['maj9', [0, 2, 4, 7, 11]], ['9', [0, 2, 4, 7, 10]], ['min9', [0, 2, 3, 7, 10]],
];

/**
 * What the keys held together are called. Two notes: the interval. Three or more: the chord ("C maj7",
 * "C maj / E" when another note is lowest). null for fewer than two notes; "—" when no name fits.
 */
export function chordOf(keys: readonly number[]): string | null {
  const pcs = [...new Set(keys.map(mod12))];
  if (pcs.length < 2) return null;
  const bass = mod12(Math.min(...keys));
  if (pcs.length === 2) return INTERVALS[mod12(pcs.find((c) => c !== bass)! - bass)];
  const roots = [bass, ...pcs.filter((c) => c !== bass)];
  for (const r of roots) {
    const set = pcs.map((c) => mod12(c - r)).sort((a, b) => a - b).join();
    const hit = CHORDS.find((c) => c[1].join() === set);
    if (hit) return `${pitchClassName(r)} ${hit[0]}${r !== bass ? ` / ${pitchClassName(bass)}` : ''}`;
  }
  return '—';
}

/** Stopped: a C maj7 held, so the keys and the readouts read before any note arrives. */
const EXAMPLE: readonly NoteTap[] = Object.freeze([60, 64, 67, 71].map((k, i) => ({ k, v: [96, 80, 100, 88][i], age: 1, t: 0.5 })));

/**
 * The notes to show. Playing: `notesIn`, the notes reaching the module: those sounding may be none.
 * Nothing has arrived yet (no notes, and the feed has heard no message: `events` absent): the example
 * chord. Once something has, an empty list is silence, not the example.
 */
export function notesOf(context: PanelContext): { live: boolean; sounding: readonly NoteTap[]; all: readonly NoteTap[] } {
  const all = context.notesIn ?? [];
  if (!all.length && context.events === undefined) return { live: false, sounding: EXAMPLE, all: EXAMPLE };
  return { live: true, sounding: all.filter((n) => n.rel === undefined), all };
}

/** The last note struck (the highest when several arrive together); null when none sounds. */
export const newestOf = (notes: readonly NoteTap[]): NoteTap | null => (notes.length
  ? notes.reduce((a, b) => (b.t < a.t || (b.t === a.t && b.k > a.k) ? b : a))
  : null);

/**
 * Every message reaching the module, newest first: `context.events` when the feed gives it; otherwise
 * the notes alone, from `notesIn` (no source, no controllers).
 */
export function eventsOf(context: PanelContext): MessageTap[] {
  if (context.events?.length) return [...context.events].sort((a, b) => a.age - b.age);
  return (context.notesIn ?? [])
    .flatMap((n): MessageTap[] => [{ age: n.t, kind: 'on', k: n.k, v: n.v }, ...(n.rel === undefined ? [] : [{ age: n.rel, kind: 'off' as const, k: n.k }])])
    .sort((a, b) => a.age - b.age);
}

/** A message as three cells: [type, data, value]. */
export function rowOf(e: MessageTap): [string, string, string] {
  switch (e.kind) {
    case 'on': return ['Note on', noteName(e.k ?? 0), velocityText(e.v ?? 0)];
    case 'off': return ['Note off', noteName(e.k ?? 0), ''];
    case 'cc': return ['CC', ccName(e.cc ?? 0), String(e.value ?? 0)];
    case 'bend': return ['Bend', '', percentText(e.value ?? 0)];
    default: return ['Pressure', e.k === undefined ? 'Channel' : noteName(e.k), String(e.value ?? 0)];
  }
}

/** The window of octaves for these keys, [first octave, count]; no keys: around middle C. 3 octaves, to 6 when the notes need it. */
export function windowOf(keys: readonly number[]): [number, number] {
  if (!keys.length) return [3, 3];
  const lo = Math.floor(Math.min(...keys) / 12);
  const hi = Math.floor(Math.max(...keys) / 12);
  const n = clamp(hi - lo + 1, 3, 6);
  return [clamp(Math.round((lo + hi) / 2 - (n - 1) / 2), 0, 11 - n), n];
}

/** How a message's age reads: "now", "2.4 s", "12 s". */
export const agoText = (t: number): string => (t < 0.05 ? 'now' : t < 10 ? `${t.toFixed(1)} s` : `${Math.round(t)} s`);
