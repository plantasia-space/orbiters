import { MODULE_MANIFEST, EFFECTS } from './manifest';
import { migrate } from './migrate';
import { wavetableScreen } from './screen';
import { motionCeilingHz } from '../../../screenKit';
import { connectionLfo, lfoCyclesAt } from '../../../sections';
import GENERATED from '../../../engines/faust/generated/wavetable.meta.js';
import { slotNotes, type PanelContext, type ParamValues } from '../../../schema';
import { MAX_NOTE_LANES } from '../../../../../rack/constants';

export { MODULE_MANIFEST as WAVETABLE_MANIFEST } from './manifest';

/** A time: ms, then seconds from one second on. */
const time = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`);
const TIMES = ['attack', 'decay', 'release', 'fAttack', 'fDecay', 'fRelease', 'mAttack', 'mDecay', 'mRelease', 'glide'];
/** The effect knob is captioned with its effect: "FM 1", "Warp 2". */
const effectCaption = (n: 1 | 2) => (values: ParamValues) => `${(EFFECTS.find((effect) => effect.value === values[`fx${n}`]) ?? EFFECTS[0]).name} ${n}`;
/** An envelope tab's top line: what to do with it. */
const drag = () => 'Drag a point, or type a value under it.';
/**
 * An LFO tab's wave: the bank's LFO it reads, the cycles it makes in 2 s at its rate (1 … 16 drawn),
 * at its Depth, and while a note plays a dot riding it, never faster than the screens' ceiling.
 */
const lfoWave = (n: 1 | 2) => (values: ParamValues, context: PanelContext, width: number, height: number, note: { t: number; off: number | null } | null) => {
  const lfo = connectionLfo(values, context, `l${n}`, n === 2 ? '1y' : '1x');
  const { hz } = lfo;
  const cycles = Math.max(1, Math.min(16, hz * 2));
  const amp = height / 2 - 7;
  const y = (u: number) => height / 2 - amp * lfoCyclesAt(lfo, u * cycles, context);
  const points = 240;
  let d = '';
  for (let i = 0; i <= points; i += 1) d += `${i ? 'L' : 'M'}${((width * i) / points).toFixed(1)} ${y(i / points).toFixed(1)}`;
  if (!note) return { d };
  const at = note.t * Math.min(motionCeilingHz(), hz) / cycles;
  const u = at - Math.floor(at);
  const x = width * u;
  const r = 3;
  return { d, mark: `M${(x - r).toFixed(1)} ${y(u).toFixed(1)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0` };
};

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const wavetableModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  migrate,
  screen: wavetableScreen,
  picture: true,
  grow: true,
  formats: Object.freeze({
    ...Object.fromEntries(TIMES.map((key) => [key, time])),
    subOctave: (value: number) => `−${Math.abs(Math.round(value))} oct`,
    // Whole percents, a decimal only when there is one (as the GUI design reads them).
    pos1: (value: number) => `${Number.isInteger(Math.round(value * 10) / 10) ? Math.round(value) : value.toFixed(1)} %`,
    pos2: (value: number) => `${Number.isInteger(Math.round(value * 10) / 10) ? Math.round(value) : value.toFixed(1)} %`,
  }),
  captions: Object.freeze({ fxAmt1: effectCaption(1), fxAmt2: effectCaption(2) }),
  waves: Object.freeze({ lfo1: lfoWave(1), lfo2: lfoWave(2) }),
  hints: Object.freeze({
    ampEnv: drag,
    filterEnv: drag,
    modEnv: drag,
    // Unison's copies count against the voices: say what Voices plays when the two don't fit.
    voice: (values: ParamValues) => {
      // What the composer plays (slotNotes), against what is asked.
      const asked = Math.round(Number(values.polyphony ?? 6));
      const notes = slotNotes(MODULE_MANIFEST, values);
      const played = notes && 'polyphony' in notes ? notes.polyphony : asked;
      return played < asked ? `Voices × Unison is at most ${MAX_NOTE_LANES}: Voices plays ${played}.` : '';
    },
  }),
});

export default wavetableModule;
