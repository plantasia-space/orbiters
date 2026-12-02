/**
 * The Orbiter's LFO bank as a test hands it to an instrument: the nine definitions (each at its
 * default but the ones given), as the voice's feed sends them (`ps-lfo`), and as a screen reads them
 * (`PanelContext.lfoBank`).
 */
import { PS_LFO_MESSAGE_TYPE } from '../../../src/audio/modules/engines/faust/musicalTime';
import { DEFAULT_LFO_VALUES, LFO_IDS, audioValuesOf, rateHz, type LfoId, type LfoValues } from '../../../src/input/lfoBankModel';
import type { PanelLfoBank } from '../../../src/audio/modules/schema';

export type BankDefinitions = Partial<Record<LfoId, Partial<LfoValues>>>;

const lfosOf = (lfos: BankDefinitions): LfoValues[] => LFO_IDS.map((id) => ({ ...DEFAULT_LFO_VALUES, ...lfos[id] }));

/** The bank's values by role, as the DSP's `ps_lfo` controls take them. */
export const bankValues = (lfos: BankDefinitions = {}): Record<string, number> => audioValuesOf(lfosOf(lfos), {});

/** The port message a unit hears them in. */
export const bankMessage = (lfos: BankDefinitions = {}) => ({ type: PS_LFO_MESSAGE_TYPE, values: bankValues(lfos) });

/** The bank as a panel's context carries it. */
export function panelBank(lfos: BankDefinitions = {}): PanelLfoBank {
  const values = lfosOf(lfos);
  return {
    lfos: Object.fromEntries(LFO_IDS.map((id, i) => [id, values[i]])) as PanelLfoBank['lfos'],
    rateHz: Object.fromEntries(LFO_IDS.map((id, i) => [id, rateHz(values[i], {}, null)])) as PanelLfoBank['rateHz'],
    rateIns: ['hz', 'beats'],
    bodyRates: {},
  };
}

/** LFO 1 X free at `hz`, a sine (the instruments' tests' moving LFO). */
export const freeLfo = (hz: number, id: LfoId = '1x'): BankDefinitions => ({ [id]: { rateIn: 'hz', hz } });
