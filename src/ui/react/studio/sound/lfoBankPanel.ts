/**
 * A module panel's side of the Orbiter's LFO bank: what its `bank:` controls show (the context's
 * `lfoBank`) and where their writes go (the bank's own parameters, at the LFO's home), so turning an
 * LFO's rate in a module turns that LFO for every axis and module reading it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useEngineLfo, useEngineParams } from '../../engine/EngineContext';
import { getPriority } from '../../../../config/Constants';
import { LFO_IDS, lfoHome, lfoParam, type LfoId, type LfoRateIn } from '../../../../input/lfoBankModel';
import { bankInputKey, parseBankKey, type ModuleManifest, type PanelLfoBank, type ParamValue } from '../../../../audio/modules/schema';
import { connectionInput, type LfoPlace } from '../../../../audio/modules/sections';

/** The bank's fields a module's controls write. */
const FIELDS = new Set(['hz', 'beats', 'octave', 'shape', 'depth']);
/** A hand's write, as the Cosmic LFO panel's knobs are. */
const WRITE_PRIORITY = getPriority('webaudio-knob');
const WRITER = Object.freeze({ source: 'ModulePanel:lfo' });

/** The prefixes of a manifest's connections to the bank (each `bank:` control's). */
function bankPrefixes(manifest: ModuleManifest | null | undefined): string[] {
  const prefixes = new Set<string>();
  for (const group of manifest?.groups ?? []) {
    for (const page of group.strip?.pages ?? []) {
      for (const key of [...page.params, ...(page.menus ?? [])]) {
        const bank = parseBankKey(key);
        if (bank) prefixes.add(bank.prefix);
      }
    }
  }
  return [...prefixes];
}

/**
 * The LFOs a slot's connections read now at `at` (its `<prefix>Input`s, else their defaults; one whose
 * dimension doesn't exist reads its place's), sorted; empty when it reads none.
 */
export function lfosRead(manifest: ModuleManifest | null | undefined, values: Readonly<Record<string, ParamValue>> | undefined, at?: LfoPlace | null): LfoId[] {
  const ids = new Set<LfoId>();
  for (const prefix of bankPrefixes(manifest)) {
    const id = connectionInput(manifest, values, prefix, at);
    if (id) ids.add(id);
  }
  return LFO_IDS.filter((id) => ids.has(id));
}

/** The bank as it stands, for a slot in dimension `place` (1 … 3). */
export function lfoBankAt(lfo: ReturnType<typeof useEngineLfo>, place: number): PanelLfoBank {
  return {
    lfos: Object.fromEntries(LFO_IDS.map((id) => [id, lfo.definition(id)])) as PanelLfoBank['lfos'],
    rateHz: Object.fromEntries(LFO_IDS.map((id) => [id, lfo.rateHz(id)])) as PanelLfoBank['rateHz'],
    rateIns: lfo.rateIns(),
    bodyRates: lfo.bodyRates(),
    dimensions: lfo.dimensions(),
    place,
  };
}

/**
 * The bank as a module's panel reads it, null when the slot reads no LFO. `place`: the slot's
 * dimension, 1 … 3. Read once on mount, then on the bank's change event (never per frame), and handed
 * on only when what the slot shows changed: the LFOs it reads, the rate ins on offer, the World's
 * bodies, the dimensions that exist. A change of another LFO re-renders nothing.
 */
export function useLfoBankView(manifest: ModuleManifest | null | undefined, values: Readonly<Record<string, ParamValue>> | undefined, place: number): PanelLfoBank | null {
  const lfo = useEngineLfo();
  // What the slot's connections store: a change of one reads again; any other value doesn't.
  const prefixes = bankPrefixes(manifest);
  const stored = prefixes.map((prefix) => String(values?.[bankInputKey(prefix)] ?? '')).join(',');
  const current = useRef(values);
  current.current = values;
  const wanted = prefixes.length ? `${stored}|${place}` : '';
  const read = useCallback((): { view: PanelLfoBank; key: string } => {
    const view = lfoBankAt(lfo, place);
    const shown = lfosRead(manifest, current.current, view);
    return { view, key: JSON.stringify([shown.map((id) => [id, view.lfos[id], view.rateHz[id]]), view.rateIns, view.bodyRates, view.dimensions, place]) };
  // `wanted` names what the read depends on beyond the bank: the stored inputs (read through the ref) and the place.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lfo, manifest, wanted]);
  // What the view was read for (the bank and the LFOs asked), and what it showed.
  const last = useRef<{ read: typeof read; key: string } | null>(null);
  const [view, setView] = useState<PanelLfoBank | null>(() => {
    if (!wanted) return null;
    const first = read();
    last.current = { read, key: first.key };
    return first.view;
  });
  useEffect(() => {
    if (!wanted) {
      last.current = null;
      setView(null);
      return undefined;
    }
    const update = () => {
      const next = read();
      if (last.current?.read === read && last.current.key === next.key) return;
      last.current = { read, key: next.key };
      setView(next.view);
    };
    // Mounted with this view already read: nothing to read again.
    if (last.current?.read !== read) update();
    return lfo.subscribe(update);
  }, [lfo, read, wanted]);
  return wanted ? view : null;
}

/**
 * The panel's sink for its `bank:` controls: true when `key` was one (and went to the bank), false for
 * any other key (the slot's own). `values` are the slot's and `at` its place (the context's bank),
 * for the LFO its connection reads.
 */
export function useLfoBankSink(manifest: ModuleManifest | null | undefined, values: Readonly<Record<string, ParamValue>>, at: LfoPlace | null | undefined): (key: string, value: number | string, commit: boolean) => boolean {
  const lfo = useEngineLfo();
  const params = useEngineParams();
  // Read when a control writes, so the sink keeps its identity while the slot's values move.
  const current = useRef({ values, at });
  current.current = { values, at };
  return useCallback((key, value, commit) => {
    const bank = parseBankKey(key);
    if (!bank) return false;
    // The LFO the controls show: the one the connection reads at its place.
    const id = connectionInput(manifest, current.current.values, bank.prefix, current.current.at);
    if (!id) return true;
    if (bank.field === 'rate-in') {
      if (commit && typeof value === 'string') lfo.setRateIn(id, value as LfoRateIn);
      return true;
    }
    if (!FIELDS.has(bank.field) || typeof value !== 'number') return true;
    const { axis, dimensionId } = lfoHome(id);
    params.setDimensionValue(lfoParam(axis, bank.field as 'hz'), dimensionId, value, WRITER, WRITE_PRIORITY, { updateIntent: commit ? 'commit' : 'live' });
    return true;
  }, [lfo, params, manifest]);
}
