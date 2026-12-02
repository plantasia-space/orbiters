import { MODULE_MANIFEST } from './manifest';
import { keysScreen } from './screen';
import { CUSTOM, captureChord, chordOf, pickSet, setNames, strumText } from './chord';
import GENERATED from '../../../engines/faust/generated/chord.meta.js';
import type { ParamValues, PanelContext, RoutedNote } from '../../../schema';

export { MODULE_MANIFEST as CHORD_MANIFEST } from './manifest';

const SET_NAMES = setNames();

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const chordModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: keysScreen,
  picture: true,
  formats: Object.freeze({
    chordSet: (value: number) => SET_NAMES[Math.max(0, Math.min(CUSTOM, Math.round(value)))],
    strum: (value: number) => strumText(value),
  }),
  // Picking a set loads its twelve chords with it, in one step; Custom leaves the cells.
  alsoSets: Object.freeze({
    chordSet: (value: string) => {
      const { chordSet: _, ...cells } = pickSet(Math.round(Number(value)));
      return cells;
    },
  }),
  // Capture: the chord held lands in the chord being edited.
  capture: Object.freeze({
    param: 'capture',
    // Only with Set: In key hides the switch, and a set it can't see is never written.
    armed: (values: ParamValues) => values.capture === 'on' && values.source !== 'inKey',
    take: (values: ParamValues, keys: readonly number[]) => captureChord(values, keys),
  }),
  // The chord's first note, after inverting: the chord itself lives in time, and the tap after the
  // module shows it.
  routeNote: (values: ParamValues, context: PanelContext, note: RoutedNote) => {
    const first = chordOf(values, context.tonality, note.key, note.vel ?? 100)[0];
    if (first.k === null) return null;
    if (first.sounds) return { key: first.k, vel: note.vel === null ? null : first.v };
    // A key named on its own (no velocity) still names where it lands.
    return note.vel === null && first.why === 'quiet' ? { key: first.k, vel: null } : null;
  },
});

export default chordModule;
