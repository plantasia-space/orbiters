// The test note modules — a synth, a transpose and an arpeggiator — offered by a development build
// behind `?noteModules=1`, so the note path can be played in the app (and in a room) before a real
// note module exists. A production build never offers them: `import.meta.env.DEV` is false there,
// and the modules are dropped with it.
//
// A generator or MIDI effect before the synth compiles in the browser (noteHead.ts), with the
// compiler `predev` emits into public/faust/.

import noteTestModule from './instruments/noteTest/latest';
import noteTestTransposeModule from './midi-effects/noteTestTranspose/latest';
import noteTestArpModule from './midi-effects/noteTestArp/latest';

export const TEST_NOTE_MODULES = /*#__PURE__*/ Object.freeze([noteTestModule, noteTestTransposeModule, noteTestArpModule]);

/** `?noteModules=1` in a development build. */
export function devNoteModulesEnabled(): boolean {
  if (!import.meta.env?.DEV || typeof location === 'undefined') return false;
  const value = (new URLSearchParams(location.search).get('noteModules') ?? '').trim().toLowerCase();
  return value === '1' || value === 'true';
}
