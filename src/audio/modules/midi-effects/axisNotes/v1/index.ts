import { MODULE_MANIFEST } from './manifest';
import { axisNotesScreen } from './screen';
import { clockRateFormat } from '../../../../notes/clock';
import { noteName } from '../../../../notes/noteNames';
import { keyIn, tonalityOf, voiceOf } from './notes';
import type { PanelContext, ParamValues } from '../../../schema';
import GENERATED from '../../../engines/faust/generated/axisNotes.meta.js';

export { MODULE_MANIFEST as AXIS_NOTES_MANIFEST } from './manifest';

/** Where each input lands in a voice's ranges now: the note it plays, the velocity, the length. */
const landing = (v: number, pick: 'note' | 'vel' | 'len') => (values: ParamValues, context: PanelContext) => {
  const voice = voiceOf(values, v, tonalityOf(values, context.tonality));
  const at = (key: string) => Math.max(0, Math.min(1, Number(values[key] ?? 50) / 100));
  if (pick === 'note') { const key = keyIn(voice, at('pitch')); return { value: key, text: noteName(key) }; }
  if (pick === 'vel') return { value: Math.round(voice.velLow + (voice.velHigh - voice.velLow) * at('velocity')) };
  return { value: voice.lenLow + (voice.lenHigh - voice.lenLow) * at('length') };
};

const steps = (value: number) => (value >= 1 ? `${+value.toFixed(2)}` : `1/${Math.round(1 / value)}`);

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const axisNotesModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  screen: axisNotesScreen,
  picture: true,
  readsNotesOut: true,
  // Expression on the instrument (SPEC §5.2): the mod wheel and pressure as set. Off, or bypassed: nothing.
  // Slide is the .dsp's.
  expression(values: ParamValues) {
    if (values.expressionOn !== 'on') return null;
    const pct = (key: string) => Math.max(0, Math.min(100, Number(values[key] ?? 0))) / 100;
    return { mod: pct('modWheel'), pressure: pct('pressure') };
  },
  liveRanges: Object.freeze(Object.fromEntries([0, 1, 2].flatMap((v) => [
    [`low${v + 1}`, landing(v, 'note')], [`velLow${v + 1}`, landing(v, 'vel')], [`lenLow${v + 1}`, landing(v, 'len')],
  ]))),
  formats: Object.freeze({
    // Clocked, Rate reads what it follows (`III · Kick+Open`, two lanes at most; on hits, its note value too).
    rate: clockRateFormat,
    ...Object.fromEntries([1, 2, 3].flatMap((n) => [[`lenLow${n}`, steps], [`lenHigh${n}`, steps]])),
    velRandom: (value: number) => (Math.round(value) ? `±${Math.round(value)}` : '0'),
    lenRandom: (value: number) => (Math.round(value) ? `±${Math.round(value)} %` : '0 %'),
  }),
});

export default axisNotesModule;
