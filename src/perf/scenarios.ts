/**
 * @file src/perf/scenarios.ts
 * @description The in-page half of a perf scenario: putting the app in a state (a Studio dock with
 * N modules and M mappings, a playing voice, the LFO on) and running what is scripted in the page
 * (an axis sweep). Pointer gestures, CPU throttling and timing windows are the runner's
 * (`perf/run.ts`), which calls these through `window.__orbitersPerf.scenario`.
 *
 * Everything goes through what the app itself calls: the engine's surfaces and the Studio session
 * (`perfExpose`), never React internals, so a scenario measures the path a user takes.
 */
import { perfHandle } from './perf';
import { MODULE_CATALOG } from '../audio/modules/catalog';
import { isMappable, listParams } from '../audio/modules/schema';
import { addMapping } from '../audio/modules/axisMapping';
import { NO_VOICE_AXES, type VoiceAxes } from '../audio/modules/axisNames';
import { lfoOnParam } from '../input/enableParams';

interface EngineHandle {
  params: {
    setDimensionValue(name: string, dimensionId: string, value: number, source: unknown, priority: number, options: Record<string, unknown>): void;
  };
  dims: { active(): string | null };
  transport: { play(): unknown; stop(): unknown; isPlaying(): boolean };
  lfo: { available(): boolean };
  modules: {
    getChains(): Record<string, { slotId: string; moduleId?: string }[]>;
    setChain(dimensionId: string, slots: { slotId: string; moduleId?: string }[]): Promise<void>;
    getAxes(): Readonly<Record<string, VoiceAxes>>;
    setAxes(dimensionId: string, axes: VoiceAxes): void;
  };
}

interface SessionHandle {
  getDoc(): { rack?: { bodies?: { world?: { dimensions?: { axes?: Record<string, { mappings?: unknown[] }> }[] } } } };
  setStep(step: string): void;
  setDockOpen(open: boolean): void;
  setDockTab(tab: string): void;
  setDockSize(size: number): void;
}

interface ModulesHandle {
  ready(): boolean;
  add(moduleId: string): void;
  mapMany(count: number): number;
  clearMappings(): void;
  chainLength(): number;
  mappingCount(): number;
}

const AXES = ['x', 'y', 'z'] as const;
/** Who a scripted sweep writes as, so the parameter counters can tell it from a hand or the LFO. */
const SWEEP_SOURCE = 'PerfSweep';

const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(what: string, read: () => T | undefined | null | false, timeoutMs = 20000): Promise<T> {
  const until = performance.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (performance.now() > until) throw new Error(`[perf] timed out waiting for ${what}`);
    await sleep(50);
  }
}

const engine = () => perfHandle<EngineHandle>('engine:main');

export interface StudioSetup {
  dockOpen: boolean;
  modules: number;
  mappings: number;
  /** Which modules, in order; Bitcrushers when omitted. */
  moduleIds?: string[];
  /** The dock's height in px; the Studio's own default when omitted. */
  dockSize?: number;
}

/** The Studio's Instrument step with its Modules dock open (or shut) on `modules` World modules. */
async function studio({ dockOpen, modules, mappings, moduleIds, dockSize }: StudioSetup) {
  const session = await waitFor('the Studio session', () => perfHandle<SessionHandle>('studio.session'));
  session.setStep('instrument');
  session.setDockTab('modules');
  session.setDockOpen(true);
  if (dockSize) session.setDockSize(dockSize);
  const dock = await waitFor('the Modules dock', () => {
    const handle = perfHandle<ModulesHandle>('studio.modules');
    return handle?.ready() ? handle : undefined;
  });
  while (dock.chainLength() < modules) {
    const before = dock.chainLength();
    dock.add(moduleIds?.[before] ?? 'ps.bitcrusher');
    await waitFor('the module to join the chain', () => dock.chainLength() > before);
  }
  dock.clearMappings();
  await frame();
  if (mappings) {
    dock.mapMany(mappings);
    await waitFor(`${mappings} mappings`, () => dock.mappingCount() >= mappings);
  }
  const built = { modules: dock.chainLength(), mappings: dock.mappingCount() };
  if (dockOpen) return built;
  // Shut the dock and report what is left: the dock is gone, and the mappings are wherever they
  // live (the state being measured: do they still drive?).
  session.setDockOpen(false);
  await frame();
  await frame();
  return { ...built, dockMounted: !!perfHandle<ModulesHandle>('studio.modules'), mappingsDriving: drivingMappings(session) };
}

/** The World's mappings, all dimensions, onto a slot the voice runs: the ones that can drive. */
function drivingMappings(session: SessionHandle): number {
  const running = new Set(Object.values(engine()?.modules.getChains() ?? {}).flat().map((slot) => slot.slotId));
  const dimensions = session.getDoc().rack?.bodies?.world?.dimensions ?? [];
  return dimensions.reduce((sum, d) => sum + Object.values(d.axes ?? {}).reduce(
    (n, axis) => n + (axis.mappings ?? []).filter((m) => running.has((m as { module: string }).module)).length, 0), 0);
}

/**
 * The active dimension's axes swept on every frame through the parameter manager, as an LFO or a
 * sensor writes them: a controlled load, the same on every run. `hz` is the sweep's own rate.
 */
async function sweep({ seconds, hz = 0.5, axes = AXES.length }: { seconds: number; hz?: number; axes?: number }) {
  const e = await waitFor('the engine', engine);
  const dimension = await waitFor('an active dimension', () => e.dims.active());
  const start = performance.now();
  let writes = 0;
  for (let now = start; now - start < seconds * 1000; now = await frame()) {
    const t = (now - start) / 1000;
    AXES.slice(0, axes).forEach((axis, i) => {
      e.params.setDimensionValue(axis, dimension, 150 * Math.sin(2 * Math.PI * hz * t + i), SWEEP_SOURCE, 50, {});
      writes += 1;
    });
  }
  return { writes };
}

/**
 * Live swaps on the chain the dock built: its last module taken out, then put back (a new unit
 * built and wired in), every `everyMs`, through the voice's own `setChain`. Each landed swap's
 * build-to-rewire time is the `modules.setChain.ms` series.
 */
async function swap({ seconds, everyMs = 250 }: { seconds: number; everyMs?: number }) {
  const e = await waitFor('the engine', engine);
  const [dimensionId, full] = await waitFor('a chain to swap on', () => Object.entries(e.modules.getChains()).find(([, slots]) => slots.length));
  const end = performance.now() + seconds * 1000;
  let swaps = 0;
  while (performance.now() < end) {
    const started = performance.now();
    await e.modules.setChain(dimensionId, swaps % 2 ? full : full.slice(0, -1));
    swaps += 1;
    await sleep(Math.max(0, everyMs - (performance.now() - started)));
  }
  // Leave the chain as the scenario found it, for the next window.
  if (swaps % 2) await e.modules.setChain(dimensionId, full);
  return { swaps };
}

/** Every axis's LFO output on (or off) in the active dimension: the real modulation path. */
async function lfo({ on }: { on: boolean }) {
  const e = await waitFor('the engine', engine);
  const dimensionId = e.dims.active();
  if (!e.lfo.available() || !dimensionId) return { axes: [] };
  AXES.forEach((axis) => e.params.setDimensionValue(lfoOnParam(axis), dimensionId, on ? 1 : 0, 'perf', 0, { updateIntent: 'commit' }));
  return { axes: [...AXES] };
}

async function play({ on }: { on: boolean }) {
  const e = await waitFor('the engine', engine);
  if (on && !e.transport.isPlaying()) await e.transport.play();
  if (!on && e.transport.isPlaying()) await e.transport.stop();
  await waitFor(on ? 'playback' : 'a stop', () => e.transport.isPlaying() === on, 30000);
  return { playing: e.transport.isPlaying() };
}

/**
 * Where the runner should press: the centre of the `index`-th match (or of the first `inside` match
 * within it), in CSS px.
 */
async function locate({ selector, index = 0, inside }: { selector: string; index?: number; inside?: string }) {
  const find = () => {
    const outer = document.querySelectorAll(selector)[index] as HTMLElement | undefined;
    return inside ? (outer?.querySelector(inside) as HTMLElement | null) ?? undefined : outer;
  };
  const element = await waitFor(`${selector}[${index}]${inside ? ` ${inside}` : ''}`, find);
  element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  await frame();
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, width: rect.width, height: rect.height };
}

/** The play monitor open (or shut): the module screens over the scene. Reports what the voice drives. */
async function monitor({ open }: { open: boolean }) {
  const info = await waitFor('the info panel', () => perfHandle<{ setMode(mode: string | null): void }>('play.info'));
  info.setMode(open ? 'monitor' : null);
  await frame();
  await frame();
  return { open, screens: document.querySelectorAll('.orbiters-react-ui__monitor-screen').length };
}

/**
 * Play mode: `moduleIds` added to the voice's chain, each with its first mappable parameter on the next
 * axis (x, y, z), so the monitor has their screens to show and the axes move them.
 */
async function chain({ moduleIds }: { moduleIds: string[] }) {
  const e = await waitFor('the engine', engine);
  const dimension = await waitFor('an active dimension', () => e.dims.active());
  const slots = moduleIds.map((moduleId, i) => ({ slotId: `perf-${i}`, moduleId }));
  await e.modules.setChain(dimension, [...(e.modules.getChains()[dimension] ?? []), ...slots]);
  const axes = e.modules.getAxes()[dimension] ?? NO_VOICE_AXES;
  let mappings = axes.mappings;
  slots.forEach(({ slotId, moduleId }, i) => {
    const param = listParams(MODULE_CATALOG.get(moduleId)?.manifest).map(({ param: p }) => p).find(isMappable);
    if (param) mappings = addMapping(mappings, AXES[i % AXES.length], slotId, param);
  });
  // Each added module's Panel on, showing its screen: what the monitor shows (six at most).
  e.modules.setAxes(dimension, { ...axes, mappings, panels: [...axes.panels.filter((panel) => !slots.some((slot) => slot.slotId === panel.slotId)), ...slots.map(({ slotId }) => ({ slotId, on: true, show: 'screen' as const }))] });
  await frame();
  return { chain: e.modules.getChains()[dimension]?.length ?? 0, mapped: AXES.reduce((n, axis) => n + mappings[axis].length, 0) };
}

async function ready() {
  await waitFor('the engine', engine, 60000);
  return { ready: true };
}

export const SCENARIO_STEPS = { ready, studio, sweep, swap, lfo, play, chain, monitor, locate } as const;
export type ScenarioStep = keyof typeof SCENARIO_STEPS;

export function runScenarioStep(step: ScenarioStep, options: Record<string, unknown> = {}): Promise<unknown> {
  const run = SCENARIO_STEPS[step] as (options: Record<string, unknown>) => Promise<unknown>;
  if (!run) throw new Error(`[perf] unknown scenario step "${step}"`);
  return run(options);
}
