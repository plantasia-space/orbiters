/** Shared frame for Vite and a React host. Nothing is saved; sound starts with Play. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, ToggleGroup, ToggleGroupItem } from 'plantasia.space-design/react';
import { DRAWER_STOPS } from 'plantasia.space-design/react/module-components';
import { ModuleChain } from '../../modules/ModuleChain';
import { chainSlots, checkChain, type ChainSlot, type ModuleChainCore } from '../../modules/chain';
import { parseModuleQuery } from '../../modules/query';
import { MODULE_CATALOG } from '../../audio/modules/catalog';
import { createEmbedEngine, type EmbedEngine } from './frameEngine';
import { openingValues, decodeAudioFile, AudioFileError, FILE_ACCEPT } from './embedInput';
import { noteSource, sourcesFor, openingSource, TRACK_LOOP_PATH, TRACK_TRIM_DB, type SourceId } from './sources';
import { decodeAudio } from 'entangled-worlds-orbiters-shared/audio';
import { getAudioContext } from '../../audio/audioContextBoot';
import { unlockAudio } from '../../audio/nativeAudio';
import { getT } from '../../i18n/index';
import { openEmbedFrame, type EmbedFrame } from '../contract';
import { openLegacyDocsMessages } from './legacyDocsMessages';
import { implicitFrameSlots } from './frameSlots';

const tr = (key: string, fallback: string) => getT()(`moduleEmbed.${key}`, { defaultValue: fallback }) as string;
type Sound = SourceId | 'tone' | 'hits';
const WORDS: Record<Sound, string> = { piano: 'Piano', drums: 'Drums', pad: 'Pad', chords: 'Chords', track: 'Track', file: 'Your file', tone: 'Tone', hits: 'Hits' };

/** `drawerHeight`: a host's drawer stop for the panel (the modules harness sets every frame's at once). */
export function ModuleFrame({ query, dev = false, drawerHeight }: { query: string; dev?: boolean; drawerHeight?: number }) {
  const asked = useMemo(() => parseModuleQuery(new URLSearchParams(query)), [query]);
  const setup = useMemo(() => {
    try {
      if (!asked) return null;
      const slots = chainSlots(asked.moduleIds, asked.set);
      const definitions = slots.map((slot) => MODULE_CATALOG.get(slot.moduleId)!);
      if (definitions.some((definition) => definition.manifest.render === 'engine')) return null;
      const instrument = definitions.find((definition) => definition.kind === 'instrument');
      const sourceDefinition = definitions[0].kind === 'generator' ? definitions[0] : instrument ?? definitions[0];
      const first = openingSource(sourceDefinition, asked.source);
      if (!first) return null;
      // Today's single MIDI-module links keep their source instrument. A requested chain must name it.
      if (!instrument && definitions[0].kind !== 'effect' && slots.length !== 1) checkChain(slots);
      if (instrument || definitions[0].kind === 'effect') checkChain(slots);
      else implicitFrameSlots(slots, sourceDefinition, first);
      // The URL's LFO keys, for the asked modules only (an implicit source slot after them takes none).
      const bank = Object.fromEntries(Object.entries(asked.set).filter(([key]) => {
        const at = /^(?:(\d+)\.)?bank:/.exec(key);
        return !!at && Number(at[1] ?? 1) <= asked.moduleIds.length;
      }));
      return { slots, bank, sourceDefinition, first, implicit: !instrument && definitions[0].kind !== 'effect' };
    } catch (error) { console.warn('[module frame] invalid module query', error); return null; }
  }, [asked]);
  if (!setup) return <p>{tr('unavailable', "This module can't be tried here yet. Open it in the Orbiter Studio.")}</p>;
  return <Frame key={query} setup={setup} dev={dev && !!asked?.dev} drawerHeight={drawerHeight} />;
}

/**
 * The embed contract with the page that frames this module (the docs' "Try it"): its height on every
 * change, so the frame never scrolls; stop when asked, or when the page is left; play state. Nothing
 * when the module is not framed (a harness or a page that renders it in place).
 */
function useFramingPage(root: { current: HTMLDivElement | null }, sleep: { current: () => void }, playing: boolean) {
  const frame = useRef<EmbedFrame | null>(null);
  const isPlaying = useRef(playing);
  const ready = useRef(false);
  useEffect(() => {
    const parent = window.parent !== window ? window.parent : null;
    if (!parent) return;
    const onStop = () => sleep.current();
    const embed = openEmbedFrame({ kind: 'module', isPlaying: () => isPlaying.current, stop: onStop }, { parent, host: window });
    const legacy = openLegacyDocsMessages(onStop, { parent, host: window });
    frame.current = {
      ...embed,
      ready() {
        if (ready.current) return;
        ready.current = true;
        embed.ready();
      },
    };
    const element = root.current;
    const observer = element && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
        const height = element.getBoundingClientRect().height;
        embed.height(height);
        legacy.height(height);
      })
      : null;
    observer?.observe(element!);
    window.addEventListener('pagehide', onStop);
    return () => {
      observer?.disconnect();
      window.removeEventListener('pagehide', onStop);
      legacy.dispose();
      embed.dispose();
      frame.current = null;
      ready.current = false;
    };
  }, [root, sleep]);
  useEffect(() => {
    isPlaying.current = playing;
    if (ready.current) frame.current?.playState(playing);
  }, [playing]);
  return frame;
}

function Frame({ setup, dev, drawerHeight }: {
  setup: { slots: ChainSlot[]; bank: Record<string, string>; sourceDefinition: NonNullable<ReturnType<typeof MODULE_CATALOG.get>>; first: SourceId; implicit: boolean };
  dev: boolean;
  drawerHeight?: number;
}) {
  const context = getAudioContext()!;
  const [source, setSource] = useState<Sound>(setup.first);
  const [engine, setEngine] = useState<EmbedEngine | null>(null);
  const [chain, setChain] = useState<ModuleChainCore | null>(null);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [height, setHeight] = useState<number>(drawerHeight ?? DRAWER_STOPS.medium);
  useEffect(() => { if (drawerHeight) setHeight(drawerHeight); }, [drawerHeight]);
  const [file, setFile] = useState<{ name: string; buffer: AudioBuffer } | null>(null);
  const root = useRef<HTMLDivElement>(null); const picker = useRef<HTMLInputElement>(null); const take = useRef(0);
  const sources: Sound[] = sourcesFor(setup.sourceDefinition);
  if (dev && setup.sourceDefinition.kind === 'effect') sources.push('tone', 'hits');
  const slots = useMemo(() => {
    if (!setup.implicit) return setup.slots;
    return implicitFrameSlots(setup.slots, setup.sourceDefinition, source as SourceId);
  }, [setup, source]);
  useEffect(() => {
    setEngine(null); setChain(null);
    const built = createEmbedEngine(slots, context, setup.bank); let gone = false;
    built.load().then(() => { if (!gone) { setEngine(built); setChain(built.chain()); } }, (error) => {
      if (!gone) { console.error('[module frame]', error); setNotice(tr('loadFailed', "This module couldn't load here.")); }
    });
    return () => { gone = true; take.current += 1; built.dispose(); };
  }, [slots, context, setup.bank]);
  const stop = useCallback(() => { take.current += 1; engine?.stop(); setPlaying(false); setBusy(false); }, [engine]);
  // What the framing page may ask of it: stop (it scrolled away or closed). The engine sleeps rather
  // than stopping, so the next Play starts at once.
  const sleep = useRef(() => {});
  useEffect(() => { sleep.current = () => { take.current += 1; engine?.sleep(); setPlaying(false); setBusy(false); }; }, [engine]);
  const frame = useFramingPage(root, sleep, playing);
  useEffect(() => { if (engine) frame.current?.ready(); }, [engine, frame]);
  const start = async (sound = source, buffer = file?.buffer) => {
    if (!engine) return;
    if (sound === 'file' && !buffer) { picker.current?.click(); return; }
    const mine = ++take.current; setNotice(null); setBusy(true);
    try {
      await unlockAudio(context);
      if (mine !== take.current) return;
      if (sound === 'tone' || sound === 'hits') engine.playNative(sound);
      else if (sound === 'file') await engine.playBuffer(buffer!);
      else if (sound === 'track') {
        const response = await fetch(new URL(TRACK_LOOP_PATH, document.baseURI));
        if (!response.ok) throw new Error('track unavailable');
        const decoded = await decodeAudio(context, await response.arrayBuffer());
        if (mine !== take.current) return;
        await engine.playBuffer(decoded, TRACK_TRIM_DB);
      } else { const notes = noteSource(setup.sourceDefinition, sound); if (notes) await engine.playNotes(notes); }
      if (mine === take.current) setPlaying(true);
    } catch (error) {
      if (mine !== take.current) return;
      console.error('[module frame]', error); setNotice(tr('sourceFailed', "This sound couldn't load. Try another one.")); stop();
    } finally { if (mine === take.current) setBusy(false); }
  };
  const pick = async (picked?: File) => {
    if (!picked) return;
    const mine = ++take.current;
    void unlockAudio(context);
    try {
      const buffer = await decodeAudioFile(picked, context);
      if (mine !== take.current) return;
      setFile({ name: picked.name, buffer }); setSource('file'); void start('file', buffer);
    } catch (error) {
      if (mine !== take.current) return;
      const code = error instanceof AudioFileError ? error.code : null;
      if (code === 'too-big') setNotice(tr('fileTooBig', 'That file is too big to try here (100 MB at most).'));
      else if (code === 'compressed') setNotice(tr('fileCompressedAiff', "Compressed AIFF can't be played here. Save it as uncompressed AIFF or WAV."));
      else setNotice(tr('fileUndecodable', "This browser can't play that file."));
    }
  };
  const defaults = () => {
    if (!chain) return;
    stop();
    try {
      let values = chain.slots.map((slot, i) => ({ ...slot, params: openingValues(chain.definitions[i].manifest, {}) }));
      if (setup.implicit) values = implicitFrameSlots(values.slice(0, 1), setup.sourceDefinition, source as SourceId).map((slot) => ({ ...slot, params: slot.params ?? {} }));
      chain.setParams(Object.fromEntries(values.map((slot) => [slot.slotId, slot.params])));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : tr('loadFailed', "This module couldn't load here."));
    }
  };
  return <div ref={root} className="dark" style={{ width: '100%', maxWidth: '100%', minWidth: 0, padding: 8, boxSizing: 'border-box', color: 'var(--foreground)' }}
    onDragOver={(event) => { if (sources.includes('file')) event.preventDefault(); }}
    onDrop={(event) => { if (sources.includes('file')) { event.preventDefault(); void pick(event.dataTransfer.files[0]); } }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 8 }}>
      <Button size="sm" disabled={!engine || busy} variant={playing ? 'default' : 'outline'} onClick={() => playing ? stop() : void start()}>{tr(playing ? 'stop' : 'play', playing ? 'Stop' : 'Play')}</Button>
      <ToggleGroup type="single" size="sm" variant="outline" value={source} onValueChange={(value) => { if (value) { stop(); setSource(value as Sound); } }}>
        {sources.map((id) => <ToggleGroupItem key={id} value={id}>{tr(`source.${id}`, WORDS[id])}</ToggleGroupItem>)}
      </ToggleGroup>
      {source === 'file' ? <Button size="sm" variant="ghost" onClick={() => picker.current?.click()}>{tr('chooseFile', 'Choose file')}</Button> : null}
      <input ref={picker} type="file" accept={FILE_ACCEPT} hidden onChange={(event) => void pick(event.target.files?.[0])} />
    </div>
    {dev ? <div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginBottom: 8 }}>
      {Object.entries(DRAWER_STOPS).map(([key, stopHeight], i) => <Button key={key} size="sm" variant={height === stopHeight ? 'default' : 'outline'} onClick={() => setHeight(stopHeight)}>{tr(key, ['Compact', 'Medium', 'Full'][i])}</Button>)}
      <Button size="sm" variant="outline" disabled={!chain} onClick={defaults}>{tr('defaults', 'Defaults')}</Button>
    </div> : null}
    {chain ? <ModuleChain chain={chain} playing={playing} drawerHeight={height} track={engine?.track() ?? undefined} /> : null}
    <p role="status" style={{ margin: '8px 0 0', textAlign: 'center' }}>{notice ?? (busy ? tr('loading', 'Loading sounds…') : source === 'file' ? file?.name : '')}</p>
  </div>;
}
