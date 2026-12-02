// Where each module's user docs live on docs.plantasia.space: the Module actions menu opens it as
// "Docs". The module's kind picks the docs category; this map holds only the page (and, for a One
// module, its section on the parent page). A module without a page yet stays out of the map and
// its menu shows no Docs item — once its page is written, adding it is one line here.

import type { ModuleKind } from '../../rack/constants';

const ORBITERS_DOCS = 'https://docs.plantasia.space/{{lang}}/docs/orbiters';
const DOCS_URL = `${ORBITERS_DOCS}/{{category}}/{{page}}`;

/** The docs category each module kind is documented under. */
export const DOCS_CATEGORY: Readonly<Record<ModuleKind, string>> = Object.freeze({
  instrument: 'instruments',
  effect: 'audio-effects',
  midi: 'midi-effects',
  generator: 'midi-effects',
});

/** Module id → its docs page within the category, `slug` or `slug#section`. */
export const MODULE_DOCS: Readonly<Record<string, string>> = Object.freeze({
  'ps.trackPlayer': 'audio-player',
  'ps.sampler': 'sampler',
  'ps.hybridDrumSynth': 'hybrid-drum-synth',
  'ps.pitchedPercussion': 'pitched-percussion',
  'ps.analogDrumSynth': 'analog-drum-synth',
  'ps.reverb': 'reverb',
  'ps.oneReverb': 'reverb#one-reverb',
  'ps.delay': 'delay',
  'ps.oneEcho': 'delay#one-echo',
  'ps.flanger': 'flanger',
  'ps.oneFlanger': 'flanger#one-flanger',
  'ps.phaser': 'phaser',
  'ps.onePhaser': 'phaser#one-phaser',
  'ps.frequencyShifter': 'frequency-shifter',
  'ps.chorus': 'chorus',
  'ps.oneChorus': 'chorus#one-chorus',
  'ps.pitchShifter': 'pitch-shifter',
  'ps.autoPanner': 'auto-panner',
  'ps.oneAutoPanner': 'auto-panner#one-auto-panner',
  'ps.tremolo': 'tremolo',
  'ps.stereoWidener': 'stereo-widener',
  'ps.utility': 'utility',
  'ps.channel': 'channel',
  'ps.waveshaper': 'waveshaper',
  'ps.drumSequencer': 'drum-sequencer',
  'ps.noteEcho': 'note-echo',
  'ps.chord': 'chord',
  'ps.noteLength': 'note-length',
  'ps.velocity': 'velocity',
  'ps.midiMonitor': 'midi-monitor',
  'ps.random': 'random',
  'ps.axisNotes': 'axis-notes',
});

/** The docs' language for the reader's: es, else en. */
const docsLang = (language: string | null | undefined) => (String(language || '').toLowerCase().startsWith('es') ? 'es' : 'en');

/** The module's docs page in the reader's language (en or es), or null while it has none. */
export function moduleDocsUrl(moduleId: string, kind: ModuleKind | undefined, language: string | null | undefined): string | null {
  const page = MODULE_DOCS[moduleId];
  if (!page || !kind) return null;
  return DOCS_URL.replace('{{lang}}', docsLang(language)).replace('{{category}}', DOCS_CATEGORY[kind]).replace('{{page}}', page);
}

/** The Orbiters page that reads the World, the Moon and the Star as a DAW's tracks, return tracks and main bus. */
export function dawDocsUrl(language: string | null | undefined): string {
  return `${ORBITERS_DOCS.replace('{{lang}}', docsLang(language))}/for-daw-users`;
}

/** The Orbiters quickstart: an Orbiter built from nothing, the guide of the Studio's first tutorial. */
export function quickstartDocsUrl(language: string | null | undefined): string {
  return `${ORBITERS_DOCS.replace('{{lang}}', docsLang(language))}/quickstart`;
}

/** The Orbiters page on playing one (axes, dimensions, Playback, MIDI, Cosmic LFO): the guide of "Play an Orbiter". */
export function interactDocsUrl(language: string | null | undefined): string {
  return `${ORBITERS_DOCS.replace('{{lang}}', docsLang(language))}/interact`;
}
