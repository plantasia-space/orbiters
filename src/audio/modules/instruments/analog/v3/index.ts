import { MODULE_MANIFEST, VOWELS } from './manifest';
import { analogScreen } from './screen';
import { migrate } from './migrate';
import GENERATED from '../../../engines/faust/generated/analog.meta.js';
import type { ModuleShortcut, ParamValues } from '../../../schema';

export { MODULE_MANIFEST as ANALOG_MANIFEST } from './manifest';

/** A time: ms, then seconds from one second on. */
const time = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`);
const TIMES = [
  'attack', 'decay', 'release', 'a2Attack', 'a2Decay', 'a2Release', 'f1Attack', 'f1Decay', 'f1Release', 'f2Attack', 'f2Decay', 'f2Release',
  'o1PitchTime', 'o2PitchTime', 'glide',
];
/** Where a source goes: "F1", "F2", or "60 · 40" between. */
const balance = (v: number) => (v <= 0 ? 'F1' : v >= 100 ? 'F2' : `${Math.round(100 - v)} · ${Math.round(v)}`);
/** A pan: "C", "L 40", "R 25". */
const pan = (v: number) => (Math.round(v) === 0 ? 'C' : `${v < 0 ? 'L' : 'R'} ${Math.abs(Math.round(v))}`);
/** A vowel: its letter near one, "A→E" between two. */
const vowel = (v: number) => {
  const u = Math.max(0, Math.min(1, v / 100)) * 4;
  const i = Math.round(u);
  return Math.abs(u - i) < 0.12 ? VOWELS[i] : `${VOWELS[Math.floor(u)]}→${VOWELS[Math.min(4, Math.floor(u) + 1)]}`;
};
/** Sync's sweep: "+1.40 oct". */
const syncOct = (v: number) => `+${v.toFixed(2)} oct`;

/**
 * What a unison set costs, measured (spec §5): a voice at Unison 2 and 4 against Off, at the default
 * choices. The Voice tab's hint says it while Unison is on.
 */
export const UNISON_COST: Readonly<Record<string, number>> = Object.freeze({ '2': 1.2, '4': 1.5 });

/**
 * Routing (spec §3.9): one pick sets the balances, never a parameter. Serial mutes Amp 1, so path 1
 * is heard only through Filter 2.
 */
export const ROUTING: ModuleShortcut = Object.freeze({
  id: 'routing',
  caption: 'Routing',
  options: [
    { value: 'single', text: 'Single', caption: 'Routing · Single: everything into Filter 1 (sets the balances)', sets: { o1Balance: 0, o2Balance: 0, noiseBalance: 0, f1ToF2: 0, amp1Level: 0 } },
    { value: 'parallel', text: 'Parallel', caption: 'Routing · Parallel: Osc 1 into Filter 1, Osc 2 into Filter 2 (sets the balances)', sets: { o1Balance: 0, o2Balance: 100, noiseBalance: 50, f1ToF2: 0, amp1Level: 0 } },
    { value: 'split', text: 'Split', caption: 'Routing · Split: every source half and half (sets the balances)', sets: { o1Balance: 50, o2Balance: 50, noiseBalance: 50, f1ToF2: 0, amp1Level: 0 } },
    { value: 'serial', text: 'Serial', caption: 'Routing · Serial: Filter 1 into Filter 2, Amp 1 muted (sets the balances)', sets: { o1Balance: 0, o2Balance: 0, noiseBalance: 0, f1ToF2: 100, amp1Level: -60 } },
  ],
  custom: { text: 'Custom', caption: 'Routing · Custom: the balances set by hand' },
});

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const analogModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  dsp: GENERATED,
  migrate,
  screen: analogScreen,
  picture: true,
  spread: true,
  grow: true,
  shortcuts: Object.freeze({ sources: ROUTING }),
  formats: Object.freeze({
    ...Object.fromEntries(TIMES.map((key) => [key, time])),
    o1Balance: balance, o2Balance: balance, noiseBalance: balance,
    amp1Pan: pan, amp2Pan: pan,
    f1Vowel: vowel, f2Vowel: vowel,
    o2Sync: syncOct,
  }),
  hints: Object.freeze({
    // Unison is outside the per-voice budget, on purpose (spec §5): say what it costs while it is on.
    voice: (values: ParamValues) => {
      const cost = UNISON_COST[String(values.unison ?? 'off')];
      return cost ? `Unison ${values.unison}: about ${cost} × the CPU of a voice. Fewer voices or Mono keep it light.` : '';
    },
  }),
});

export default analogModule;
