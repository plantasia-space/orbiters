/**
 * A standalone chain's own LFO bank: the Orbiter's nine LFOs (`lfoBankModel.ts`), kept by the chain
 * alone. No World (so no bodies: an LFO's rate is Hz or Beats), no room, no axes, nothing routed or
 * saved. Its definitions reach the chain's units through its musical-time feed, as an Orbiter's
 * bank reaches a voice's, and its `bank:` controls write here.
 */
import { LFO_RATES } from '../sync/lfoClock';
import {
  DEFAULT_LFO_VALUES, LFO_IDS, audioValuesOf, rateHz, rateInWrites, rateInsOf, withField,
  type LfoDefinitionField, type LfoId, type LfoRateIn, type LfoTempo, type LfoValues,
} from '../input/lfoBankModel';
import type { PanelLfoBank } from '../audio/modules/schema';

/** No World around a chain: no body to run on. */
const NO_BODIES = Object.freeze({});
const RATE_INS = Object.freeze(rateInsOf(NO_BODIES));
/**
 * Where a chain's LFOs start: on the tempo at a quarter note (the bank's default Beats). The
 * Orbiter's default is a body of its World, which a chain has not.
 */
const CHAIN_LFO: Readonly<LfoValues> = Object.freeze({ ...DEFAULT_LFO_VALUES, rateIn: 'beats' });

export interface ChainLfoBank {
  /** The bank as a panel reads it; a new object after every change. */
  view(): PanelLfoBank;
  /** One field of an LFO written (a rate in by its name; any other field by its value). */
  write(id: LfoId, field: LfoDefinitionField, value: number | string): void;
  /** Told after every write, whichever chain on the bank made it. */
  subscribe(listener: () => void): () => void;
}

type BankFeed = { setLfoBank(values: Readonly<Record<string, number>>): void };
/** The bank on each feed: one per feed, made by the first chain on it. */
const banks = new WeakMap<BankFeed, ChainLfoBank>();

/**
 * The bank a chain's feed carries, and whether this chain owns it. The first chain on a feed makes it
 * and feeds it (`owner`); a chain on a passed-in feed (an audition source beside a module's chain)
 * reads and turns that same bank, never a new one that would put the shared feed back to the defaults.
 */
export function chainLfoBankOn(audio: BankFeed, tempo: () => LfoTempo | null): { bank: ChainLfoBank; owner: boolean } {
  const held = banks.get(audio);
  if (held) return { bank: held, owner: false };
  const bank = createChainLfoBank(audio, tempo);
  banks.set(audio, bank);
  return { bank, owner: true };
}

function createChainLfoBank(audio: BankFeed, tempo: () => LfoTempo | null): ChainLfoBank {
  const lfos = LFO_IDS.map(() => ({ ...CHAIN_LFO }));
  let view: PanelLfoBank | null = null;
  let viewTempo = '';
  const listeners = new Set<() => void>();
  const send = () => audio.setLfoBank(audioValuesOf(lfos, NO_BODIES));
  send();
  return {
    view() {
      // A Beats rate runs at the tempo: a new tempo is a new view.
      const now = tempo();
      const key = now ? `${now.bpm}/${now.beatsPerBar}` : '';
      if (!view || key !== viewTempo) {
        viewTempo = key;
        view = {
          lfos: Object.fromEntries(LFO_IDS.map((id, i) => [id, lfos[i]])) as PanelLfoBank['lfos'],
          rateHz: Object.fromEntries(LFO_IDS.map((id, i) => [id, rateHz(lfos[i], NO_BODIES, now)])) as PanelLfoBank['rateHz'],
          rateIns: RATE_INS,
          bodyRates: NO_BODIES,
        };
      }
      return view;
    },
    write(id, field, value) {
      const i = LFO_IDS.indexOf(id);
      if (i < 0) return;
      let next = lfos[i];
      if (field === 'rate-in') {
        if (typeof value !== 'string' || !RATE_INS.includes(value as LfoRateIn)) return;
        for (const [f, v] of rateInWrites(next, value as LfoRateIn, rateHz(next, NO_BODIES, tempo()))) next = withField(next, f, v);
      } else {
        const n = Number(value);
        if (!Number.isFinite(n)) return;
        next = withField(next, field, field === 'beats' ? Math.max(0, Math.min(LFO_RATES.length - 1, n)) : n);
      }
      lfos[i] = next;
      view = null;
      send();
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
