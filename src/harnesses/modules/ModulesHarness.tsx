/**
 * Every module side by side, for refining their panels and screens: the three groups as tabs, a
 * pinned set to compare across groups, one drawer stop and one card width for all. Each card is the
 * docs' own module frame (its panel, its screen and its audition sound), mounted when first scrolled
 * near. One card sounds at a time unless Solo is off. The view lives in the URL, so a reload or a
 * shared link opens the same comparison; edits to a module's files redraw through HMR.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Badge, Button, Input, Switch, Tabs, TabsList, TabsTrigger, ToggleGroup, ToggleGroupItem } from 'plantasia.space-design/react';
import { DRAWER_STOPS } from 'plantasia.space-design/react/module-components';
import { ModuleFrame } from '../../embed/module/ModuleFrame';
import { CostTable } from './Cost';
import { GROUPS, HARNESS_MODULES, type GroupId, type HarnessModule } from './groups';
import { BOXES, DEVICES, FORMAT_SAMPLES, GENERATOR_SAMPLES, PlayMonitor, type Box, type Device, type MonitorSlot } from './PlayMonitor';

type View = GroupId | 'pinned' | 'monitor';
type Stop = keyof typeof DRAWER_STOPS;
/** Card widths: a phone's drawer, a tablet's, a desktop's; Fit fills the row. */
const WIDTHS = { fit: 0, phone: 390, tablet: 768, desktop: 1180 } as const;
type Width = keyof typeof WIDTHS;

type Show = 'pinned' | 'combos' | 'cost';

interface State { view: View; pinned: string[]; stop: Stop; width: Width; query: string; solo: boolean; device: Device; box: Box; show: Show; lines: string[] }

function readUrl(): State {
  const p = new URLSearchParams(window.location.search);
  const view = p.get('g') as View | null;
  const stop = p.get('h') as Stop | null;
  const width = p.get('w') as Width | null;
  return {
    view: view && (view === 'pinned' || view === 'monitor' || GROUPS.some((g) => g.id === view)) ? view : 'audio',
    pinned: (p.get('pin') ?? '').split(',').filter((id) => HARNESS_MODULES.some((m) => m.short === id)),
    stop: stop && stop in DRAWER_STOPS ? stop : 'full',
    width: width && width in WIDTHS ? width : 'fit',
    query: p.get('q') ?? '',
    solo: p.get('solo') !== '0',
    device: (p.get('dev') ?? '') in DEVICES ? p.get('dev') as Device : 'phone',
    lines: (p.get('lines') ?? '').split(',').filter(Boolean),
    box: (p.get('box') ?? '') in BOXES ? p.get('box') as Box : 'play',
    show: p.get('combos') === '1' ? 'combos' : p.get('show') === 'cost' ? 'cost' : 'pinned',
  };
}

function writeUrl(s: State) {
  const p = new URLSearchParams();
  p.set('g', s.view);
  if (s.pinned.length) p.set('pin', s.pinned.join(','));
  p.set('h', s.stop); p.set('w', s.width);
  if (s.query) p.set('q', s.query);
  if (!s.solo) p.set('solo', '0');
  if (s.view === 'monitor') { p.set('dev', s.device); p.set('box', s.box); if (s.show === 'combos') p.set('combos', '1'); if (s.show === 'cost') p.set('show', 'cost'); }
  if (s.lines.length) p.set('lines', s.lines.join(','));
  // Values the monitor draws with (PlayMonitor reads them once): kept as they came.
  const given = new URLSearchParams(window.location.search).get('set');
  if (given) p.set('set', given);
  history.replaceState(null, '', `${window.location.pathname}?${p}`);
}

/**
 * Every pairing of five formats, top and bottom, in one column (5 × 5), three columns a device: each
 * scene's six places, row by row, hold three pairs, one over the other.
 */
const COMBO_SCENES: MonitorSlot[][] = (() => {
  const sample = (at: number): MonitorSlot => ({ module: HARNESS_MODULES.find((m) => m.short === FORMAT_SAMPLES[at].short)!, asLines: FORMAT_SAMPLES[at].asLines });
  const pairs = FORMAT_SAMPLES.flatMap((_, top) => FORMAT_SAMPLES.map((__, bottom) => [sample(top), sample(bottom)] as const));
  const scenes: MonitorSlot[][] = [];
  for (let i = 0; i < pairs.length; i += 3) {
    // The last scene is filled from the first pairs again: every column holds a pair.
    const three = [...pairs.slice(i, i + 3), ...pairs].slice(0, 3);
    scenes.push([...three.map((pair) => pair[0]), ...three.map((pair) => pair[1])]);
  }
  // Each generator in place 1 over each format, the other columns holding two of the usual pairs: one generator a scene.
  const find = (short: string) => HARNESS_MODULES.find((m) => m.short === short)!;
  for (const generator of GENERATOR_SAMPLES) {
    for (let at = 0; at < FORMAT_SAMPLES.length; at++) {
      scenes.push([{ module: find(generator), asLines: false }, sample(1), sample(3), sample(at), sample(2), sample(4)]);
    }
  }
  return scenes;
})();
/** The first scenes are the 25 format pairings; the rest lead with a generator. */
const PAIR_SCENES = Math.ceil(FORMAT_SAMPLES.length ** 2 / 3);

/**
 * Stops every sounding frame but `keep`, by pressing its own Stop: synchronous and per frame. (A
 * window-wide stop message would arrive after the pressed frame's async start and cancel it too.)
 */
const stopAll = (keep?: Element) => {
  for (const card of document.querySelectorAll('[data-harness-card]')) {
    if (card === keep) continue;
    for (const button of card.querySelectorAll('button')) if (button.textContent?.trim() === 'Stop') button.click();
  }
};
/** Vite's dev server opens a repo file in the editor it finds. */
const openInEditor = (file: string) => void fetch(`/__open-in-editor?file=${encodeURIComponent(file)}`);

export function ModulesHarness() {
  const [state, setState] = useState<State>(readUrl);
  const set = (patch: Partial<State>) => setState((s) => ({ ...s, ...patch }));
  useEffect(() => writeUrl(state), [state]);

  const shown = useMemo(() => {
    const q = state.query.trim().toLowerCase();
    return HARNESS_MODULES
      .filter((m) => state.view === 'pinned' || state.view === 'monitor' ? state.pinned.includes(m.short) : m.group === state.view)
      .filter((m) => !q || m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q));
  }, [state.view, state.pinned, state.query]);
  const count = (view: View) => view === 'pinned' ? state.pinned.length : HARNESS_MODULES.filter((m) => m.group === view).length;
  // Pinned order is the monitor's: its places, row by row.
  const pinnedInOrder = state.pinned.map((short) => HARNESS_MODULES.find((m) => m.short === short)!).filter(Boolean);
  const togglePin = (short: string) => set({ pinned: state.pinned.includes(short) ? state.pinned.filter((id) => id !== short) : [...state.pinned, short] });

  const columns = state.width === 'fit' ? 'repeat(auto-fill, minmax(min(100%, 560px), 1fr))' : `repeat(auto-fill, ${WIDTHS[state.width]}px)`;
  return <div style={{ minHeight: '100vh', boxSizing: 'border-box' }}>
    <header style={{ position: 'sticky', top: 0, zIndex: 10, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: '10px 16px', background: 'var(--background)', borderBottom: '1px solid var(--border)' }}>
      <strong style={{ marginRight: 4 }}>Modules harness</strong>
      <Tabs value={state.view} onValueChange={(value) => set({ view: value as View })}>
        <TabsList>
          {GROUPS.map((g) => <TabsTrigger key={g.id} value={g.id}>{g.title} <Badge variant="secondary" style={{ marginLeft: 6 }}>{count(g.id)}</Badge></TabsTrigger>)}
          <TabsTrigger value="pinned">Pinned <Badge variant="secondary" style={{ marginLeft: 6 }}>{count('pinned')}</Badge></TabsTrigger>
          <TabsTrigger value="monitor">Play monitor</TabsTrigger>
        </TabsList>
      </Tabs>
      <Input placeholder="Filter" value={state.query} onChange={(event) => set({ query: event.target.value })} style={{ width: 160 }} />
      <Labelled label="Drawer">
        <ToggleGroup type="single" size="sm" variant="outline" value={state.stop} onValueChange={(value) => value && set({ stop: value as Stop })}>
          {(Object.keys(DRAWER_STOPS) as Stop[]).map((stop) => <ToggleGroupItem key={stop} value={stop}>{stop[0].toUpperCase() + stop.slice(1)}</ToggleGroupItem>)}
        </ToggleGroup>
      </Labelled>
      <Labelled label="Width">
        <ToggleGroup type="single" size="sm" variant="outline" value={state.width} onValueChange={(value) => value && set({ width: value as Width })}>
          {(Object.keys(WIDTHS) as Width[]).map((w) => <ToggleGroupItem key={w} value={w}>{w === 'fit' ? 'Fit' : `${WIDTHS[w]}`}</ToggleGroupItem>)}
        </ToggleGroup>
      </Labelled>
      <Labelled label="Solo"><Switch checked={state.solo} onCheckedChange={(solo) => set({ solo })} /></Labelled>
      <Button size="sm" variant="outline" onClick={() => stopAll()}>Stop all</Button>
    </header>
    {state.view === 'monitor' ? <main style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Labelled label="Device">
        <ToggleGroup type="single" size="sm" variant="outline" value={state.device} onValueChange={(value) => value && set({ device: value as Device })}>
          {(Object.keys(DEVICES) as Device[]).map((d) => <ToggleGroupItem key={d} value={d}>{d}</ToggleGroupItem>)}
        </ToggleGroup>
      </Labelled>
      <Labelled label="Show">
        <ToggleGroup type="single" size="sm" variant="outline" value={state.show} onValueChange={(value) => value && set({ show: value as Show })}>
          <ToggleGroupItem value="pinned">Pinned</ToggleGroupItem>
          <ToggleGroupItem value="combos">All combinations</ToggleGroupItem>
          <ToggleGroupItem value="cost">Cost</ToggleGroupItem>
        </ToggleGroup>
      </Labelled>
      <Labelled label="Box (Play = today's 1.5–3:1)">
        <ToggleGroup type="single" size="sm" variant="outline" value={state.box} onValueChange={(value) => value && set({ box: value as Box })}>
          {(Object.keys(BOXES) as Box[]).map((b) => <ToggleGroupItem key={b} value={b}>{b === 'play' ? 'Play' : b}</ToggleGroupItem>)}
        </ToggleGroup>
      </Labelled>
      {state.show === 'cost' ? <CostTable modules={pinnedInOrder.length ? pinnedInOrder : HARNESS_MODULES.filter((m) => m.definition.screen)} />
        : state.show === 'combos' ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
        {COMBO_SCENES.map((scene, i) => <PlayMonitor key={i} title={i < PAIR_SCENES ? `${i + 1} / ${COMBO_SCENES.length}` : `${i + 1} / ${COMBO_SCENES.length} · ${scene[0].module.name} over ${FORMAT_SAMPLES[(i - PAIR_SCENES) % FORMAT_SAMPLES.length].label}`} slots={scene} device={state.device} box={state.box} />)}
      </div> : pinnedInOrder.length ? <PlayMonitor slots={pinnedInOrder.map((module) => ({ module, asLines: state.lines.includes(module.short) }))} device={state.device} box={state.box}
        onToggle={(at) => { const short = pinnedInOrder[at].short; set({ lines: state.lines.includes(short) ? state.lines.filter((id) => id !== short) : [...state.lines, short] }); }} />
        : <p style={{ opacity: 0.7 }}>Pin up to six modules: they take the grid's places in pin order, row by row, as play shows the Panels that are on. Tap one above the device to switch it between its screen and its range lines. Or show All combinations.</p>}
    </main> : shown.length ? <main style={{ display: 'grid', gridTemplateColumns: columns, gap: 16, padding: 16, alignItems: 'start' }}>
      {shown.map((m) => <Card key={m.id} module={m} stop={state.stop} solo={state.solo} pinned={state.pinned.includes(m.short)} onPin={() => togglePin(m.short)} />)}
    </main> : <p style={{ padding: 16, opacity: 0.7 }}>{state.view === 'pinned' ? 'Nothing pinned yet. Pin modules from any group to compare them here.' : 'No module matches the filter.'}</p>}
  </div>;
}

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, opacity: 0.9 }}>{label}{children}</span>;
}

function Card({ module, stop, solo, pinned, onPin }: { module: HarnessModule; stop: Stop; solo: boolean; pinned: boolean; onPin: () => void }) {
  const box = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState(false);
  // Mounted once near the viewport and kept, so knob changes survive scrolling.
  useEffect(() => {
    const element = box.current;
    if (!element || seen) return;
    const observer = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setSeen(true); }, { rootMargin: '400px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [seen]);
  const query = `?embed=module&module=${module.short}&dev=1`;
  // Solo: pressing a frame's Play first stops every other frame.
  const onClickCapture = (event: React.MouseEvent) => {
    if (!solo) return;
    const button = (event.target as HTMLElement).closest('button');
    if (button && button.textContent?.trim() === 'Play') stopAll(box.current ?? undefined);
  };
  return <section ref={box} data-harness-card="" onClickCapture={onClickCapture} style={{ minWidth: 0, border: '1px solid var(--border)', borderRadius: 10, background: 'var(--card)', overflow: 'hidden' }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '6px 10px', borderBottom: '1px solid var(--border)', fontSize: 12 }}>
      <strong style={{ fontSize: 13 }}>{module.name}</strong>
      <code style={{ opacity: 0.6 }}>{module.id}</code>
      <Badge variant="outline">{module.definition.kind}</Badge>
      <span style={{ flex: 1 }} />
      {/* The editor links need Vite's dev server (`/__open-in-editor`): not on a built page. */}
      {import.meta.env.DEV && module.files.screen ? <Button size="sm" variant="ghost" onClick={() => openInEditor(module.files.screen!)}>{module.files.screen.split('/').pop()}</Button> : null}
      {import.meta.env.DEV && module.files.manifest ? <Button size="sm" variant="ghost" onClick={() => openInEditor(module.files.manifest!)}>manifest</Button> : null}
      <Button size="sm" variant="ghost" asChild><a href={`/embed.html${query}`} target="_blank" rel="noreferrer">Alone</a></Button>
      <Button size="sm" variant={pinned ? 'default' : 'outline'} onClick={onPin}>{pinned ? 'Pinned' : 'Pin'}</Button>
    </div>
    {seen ? <ModuleFrame query={query} dev drawerHeight={DRAWER_STOPS[stop]} /> : <div style={{ height: DRAWER_STOPS[stop] + 60 }} />}
  </section>;
}
