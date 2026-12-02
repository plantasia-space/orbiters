/**
 * @file src/ui/react/studio/sound/SamplerInstrument.tsx
 * @description A module's sample instrument in the Studio (the Sampler's): what its panel header and
 * screen read (the reference the rack stores, and where its load is on this device), and the list
 * it is picked from (the design library's InstrumentPicker: in a Popover under the header, and in
 * play as the module's own surface).
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Popover, PopoverAnchor, PopoverContent } from 'plantasia.space-design/react';
import {
  InstrumentPicker, type InstrumentLoadView, type InstrumentPickerLibrary, type InstrumentPickerProps, type ModulePanelAsset,
} from 'plantasia.space-design/react/module-components';
import type { AssetView, ModuleDefinition } from '../../../../audio/modules/schema';
import {
  instrumentHeld, instrumentLoad, onInstrumentLoads, retryInstrument,
} from '../../../../audio/samples/instrumentLoads';
import {
  instrumentRef, knownInstrument, loadIndex, loadLibrary, parseInstrumentRef, type Library,
} from '../../../../audio/samples/sampleLibrary';
import { roomStore } from '../../../../room/roomStore';

/** What every instrument may hold on one head, MB (shown in the picker). */
const BUDGET_MB = 24;

/** The module's sample-instrument asset, if it has one: its key, caption and the reference the slot plays. */
export function sampleAssetOf(definition: ModuleDefinition | undefined, assets: Readonly<Record<string, string>> | undefined) {
  const asset = definition?.manifest.assets?.find((a) => a.kind === 'sampleInstrument');
  return asset ? { key: asset.key, caption: asset.caption, ref: assets?.[asset.key] ?? asset.default } : null;
}

/** The list's name for an instrument: a released Orbiter's pinned reference (`…@3`) is its instrument's row. */
const listedRef = (ref: string) => {
  const parsed = parseInstrumentRef(ref);
  return parsed ? instrumentRef(parsed.library, parsed.instrument) : ref;
};

const subscribeRoom = (listener: () => void) => roomStore.subscribe(listener);
const readRoom = () => roomStore.isActive;
const noSubscribe = () => () => {};

/** Its files in and drawn, only the node's swap to come (that waits for audio): nothing to wait for on screen. */
const drawn = (view: AssetView | null, load: { ref: string; progress: number }) => load.progress >= 1 && view?.held?.ref === load.ref;

/** Where the slot's instrument is on this device, re-read whenever any load moves. Inactive, it listens to nothing. */
export function useAssetView(dimensionId: string | undefined, slotId: string, active: boolean): AssetView | null {
  const read = useCallback(() => (active && dimensionId ? instrumentLoad(dimensionId, slotId) : null), [active, dimensionId, slotId]);
  const readHeld = useCallback(() => (active && dimensionId ? instrumentHeld(dimensionId, slotId) : null), [active, dimensionId, slotId]);
  const subscribe = active ? onInstrumentLoads : noSubscribe;
  const load = useSyncExternalStore(subscribe, read);
  const held = useSyncExternalStore(subscribe, readHeld);
  // In a room the screen says the room plays on, followed as the room comes and goes.
  const inRoom = useSyncExternalStore(active ? subscribeRoom : noSubscribe, readRoom);
  return useMemo(() => (active ? { load, held, inRoom } : null), [active, load, held, inRoom]);
}

/** The panel header's button for it: the name, and the load as the header shows it. */
export function panelAsset(caption: string, ref: string, view: AssetView | null, open: boolean): ModulePanelAsset {
  const parsed = parseInstrumentRef(ref);
  const name = knownInstrument(ref)?.name ?? view?.held?.entry.name ?? parsed?.instrument ?? ref;
  const load = view?.load?.ref === ref ? view.load : null;
  if (load?.state === 'loading' && !drawn(view, load)) return { caption, name, open, state: roomStore.isActive ? 'room' : 'loading', progress: load.progress };
  if (load?.state === 'failed') return { caption, name, open, state: 'failed', note: load.note };
  return { caption, name, open };
}

/** The libraries, read as the list mounts (sampleLibrary keeps each read: a list opened again finds them at once). */
function useLibraries() {
  const [libraries, setLibraries] = useState<Library[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (libraries) return undefined;
    let live = true;
    setFailed(null);
    loadIndex()
      .then((index) => Promise.all(index.libraries.map((library) => loadLibrary(library.id))))
      .then((all) => { if (live) setLibraries(all); })
      .catch((error: unknown) => { if (live) setFailed(error instanceof Error ? error.message : String(error)); });
    return () => { live = false; };
  }, [libraries, attempt]);
  return { libraries, failed, reload: () => setAttempt((n) => n + 1) };
}

/**
 * The instrument list (the design library's InstrumentPicker), its libraries read once it mounts: in
 * the Studio under the panel's header button, in play as the module's own surface. A pick swaps the
 * instrument on the same node (the module keeps every value); the row shows the load.
 */
export function SamplerInstrumentList({
  current, view, dimensionId, slotId, onPick, onClose, style,
}: {
  current: string;
  view: AssetView | null;
  dimensionId: string | undefined;
  slotId: string;
  onPick: (ref: string) => void;
  /** Its close button; none without it (a surface stays). */
  onClose?: () => void;
  style?: InstrumentPickerProps['style'];
}) {
  const { libraries, failed, reload } = useLibraries();
  const items = useMemo<InstrumentPickerLibrary[]>(() => (libraries ?? []).map((library) => ({
    id: library.id,
    name: library.name,
    source: library.source,
    licence: library.licence,
    instruments: library.instruments.map((instrument) => ({
      ref: instrumentRef(library.id, instrument.id),
      name: instrument.name,
      tags: instrument.tags,
      zones: instrument.zones.length,
      layers: instrument.layers,
      roundRobins: instrument.roundRobins,
      sizeMb: instrument.bytes / (1024 * 1024),
      source: instrument.from,
      licence: instrument.zones[0]?.licence ?? library.licence,
    })),
  })), [libraries]);
  const loads = useMemo<Record<string, InstrumentLoadView>>(() => {
    const load = view?.load;
    if (load?.state === 'loading' && !drawn(view, load)) return { [listedRef(load.ref)]: { state: roomStore.isActive ? 'room' : 'loading', progress: load.progress } };
    if (load?.state === 'failed') return { [listedRef(load.ref)]: { state: 'failed', note: load.note } };
    return {};
  }, [view]);
  return (
    <InstrumentPicker
      libraries={items}
      current={listedRef(current)}
      loads={loads}
      budgetMb={BUDGET_MB}
      {...(failed ? { status: { state: 'failed' as const, note: `Couldn't read the libraries (${failed})` } } : !libraries ? { status: { state: 'loading' as const } } : {})}
      onReload={reload}
      onPick={onPick}
      onRetry={() => { if (dimensionId) retryInstrument(dimensionId, slotId); }}
      {...(onClose ? { onClose } : {})}
      style={style}
    />
  );
}

/** The instrument list, opened from the panel's header button: anchored at the header's right edge. */
export function SamplerInstrumentPicker({
  open, onOpenChange, current, view, dimensionId, slotId, onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  current: string;
  view: AssetView | null;
  dimensionId: string | undefined;
  slotId: string;
  onPick: (ref: string) => void;
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        <span aria-hidden className="self-stretch" style={{ width: 0 }} />
      </PopoverAnchor>
      <PopoverContent align="end" className="dark orb-studio__portal-surface" style={{ width: 340, padding: 0 }}>
        <SamplerInstrumentList
          current={current}
          view={view}
          dimensionId={dimensionId}
          slotId={slotId}
          onPick={onPick}
          onClose={() => onOpenChange(false)}
          style={{ border: 'none', maxHeight: 520 }}
        />
      </PopoverContent>
    </Popover>
  );
}
