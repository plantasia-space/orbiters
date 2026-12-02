/**
 * @file perf/scenarios.ts
 * @description What the runner measures: each scenario is a page, a state to put it in, and what
 * happens during a window. Edit mode is the Studio demo (no sign-in); play mode is the app's own
 * start page. Pointer gestures go through the browser's real input path (`Page.drag`); the axis
 * sweep is scripted in the page, the same on every run.
 */
import type { Page } from './cdp';

type Step = (name: string, options?: Record<string, unknown>) => Promise<unknown>;

export interface Scenario {
  name: string;
  path: string;
  setup?: (step: Step) => Promise<unknown>;
  act: (context: { page: Page; step: Step; seconds: number }) => Promise<unknown>;
}

const STUDIO = '/?mode=edit&demo=1&studioV2=1';
const PLAY = '/';

const idle = ({ seconds }: { seconds: number }) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));
const sweep = ({ step, seconds }: { step: Step; seconds: number }) => step('sweep', { seconds });

/** The three modules whose screens read the output spectrum. */
const FILTERS = ['ps.filters', 'ps.parametricEq', 'ps.multimodeFilter'];

const studio = (options: { dockOpen: boolean; modules: number; mappings: number; moduleIds?: string[] }) => (step: Step) => step('studio', options);

/** A knob on the first module after the axes module, dragged up and down like a finger would. */
async function knobDrag({ page, step, seconds }: { page: Page; step: Step; seconds: number }) {
  const at = (await step('locate', { selector: '[data-slot="module-panel"]', index: 1, inside: '[data-slot="knob"]' })) as { x: number; y: number };
  await page.drag({ x: at.x, y: at.y, dx: 0, dy: -60, steps: Math.round(seconds * 60) });
}

/** The X axis's knob in play dragged up and down: a hand on the axes while the monitor is open. */
async function axisDrag({ page, step, seconds }: { page: Page; step: Step; seconds: number }) {
  const at = (await step('locate', { selector: '.orbiters-react-ui__axis-column[data-axis="x"]', inside: '[data-slot="knob"], webaudio-knob, canvas' })) as { x: number; y: number };
  await page.drag({ x: at.x, y: at.y, dx: 0, dy: -60, steps: Math.round(seconds * 60) });
}

/** The dock's handle dragged up and down: every module re-fits its height on every frame. */
async function dockResize({ page, step, seconds }: { page: Page; step: Step; seconds: number }) {
  const at = (await step('locate', { selector: '[data-slot="bottom-dock-handle"]' })) as { x: number; y: number };
  await page.drag({ x: at.x, y: at.y, dx: 0, dy: -120, steps: Math.round(seconds * 60) });
}

export const SCENARIOS: Scenario[] = [
  // Edit mode: what the Studio costs at rest, per module in the drawer.
  { name: 'edit.dock-closed', path: STUDIO, setup: studio({ dockOpen: false, modules: 0, mappings: 0 }), act: idle },
  { name: 'edit.dock-open.modules-0', path: STUDIO, setup: studio({ dockOpen: true, modules: 0, mappings: 0 }), act: idle },
  { name: 'edit.dock-open.modules-1', path: STUDIO, setup: studio({ dockOpen: true, modules: 1, mappings: 0 }), act: idle },
  { name: 'edit.dock-open.modules-3', path: STUDIO, setup: studio({ dockOpen: true, modules: 3, mappings: 0 }), act: idle },
  // Edit mode: the axes moving, with 0 / 3 / 9 of the chain's parameters mapped to them.
  { name: 'edit.sweep.mappings-0', path: STUDIO, setup: studio({ dockOpen: true, modules: 3, mappings: 0 }), act: sweep },
  { name: 'edit.sweep.mappings-3', path: STUDIO, setup: studio({ dockOpen: true, modules: 3, mappings: 3 }), act: sweep },
  { name: 'edit.sweep.mappings-9', path: STUDIO, setup: studio({ dockOpen: true, modules: 3, mappings: 9 }), act: sweep },
  // The same sweep with the dock shut: how many mapped writes still reach the modules.
  { name: 'edit.sweep.mappings-9.dock-closed', path: STUDIO, setup: studio({ dockOpen: false, modules: 3, mappings: 9 }), act: sweep },
  // Edit mode: hands on the drawer.
  { name: 'edit.knob-drag.modules-3', path: STUDIO, setup: studio({ dockOpen: true, modules: 3, mappings: 0 }), act: knobDrag },
  { name: 'edit.dock-resize.modules-3', path: STUDIO, setup: studio({ dockOpen: true, modules: 3, mappings: 0 }), act: dockResize },
  // Edit mode while the voice plays through the chain.
  {
    name: 'edit.playing.sweep.mappings-9',
    path: STUDIO,
    setup: async (step) => {
      const state = await step('studio', { dockOpen: true, modules: 3, mappings: 9 });
      await step('play', { on: true });
      return state;
    },
    act: sweep,
  },
  // The same with the three spectrum screens (Filters, Parametric EQ, Multimode Filter).
  {
    name: 'edit.playing.sweep.filters',
    path: STUDIO,
    setup: async (step) => {
      const state = await step('studio', { dockOpen: true, modules: 3, mappings: 9, moduleIds: FILTERS });
      await step('play', { on: true });
      return state;
    },
    act: sweep,
  },
  {
    name: 'edit.playing.filters',
    path: STUDIO,
    setup: async (step) => {
      const state = await step('studio', { dockOpen: true, modules: 3, mappings: 0, moduleIds: FILTERS });
      await step('play', { on: true });
      return state;
    },
    act: idle,
  },
  // Edit mode while the voice plays: a module taken out of the chain and put back, four times a
  // second (build to rewire per swap: `modules.setChain.ms`).
  {
    name: 'edit.playing.swap.modules-3',
    path: STUDIO,
    setup: async (step) => {
      const state = await step('studio', { dockOpen: true, modules: 3, mappings: 0 });
      await step('play', { on: true });
      return state;
    },
    act: ({ step, seconds }) => step('swap', { seconds }),
  },
  // Play mode: the app as a listener meets it.
  { name: 'play.stopped', path: PLAY, act: idle },
  { name: 'play.playing', path: PLAY, setup: (step) => step('play', { on: true }), act: idle },
  { name: 'play.playing.sweep', path: PLAY, setup: (step) => step('play', { on: true }), act: sweep },
  {
    name: 'play.playing.lfo',
    path: PLAY,
    setup: async (step) => {
      await step('play', { on: true });
      return step('lfo', { on: true });
    },
    act: idle,
  },
  // Play mode with the monitor open: its module screens over the scene while the LFO or a hand moves the axes.
  {
    name: 'play.monitor.playing.lfo',
    path: PLAY,
    setup: async (step) => {
      await step('play', { on: true });
      await step('chain', { moduleIds: FILTERS });
      await step('lfo', { on: true });
      return step('monitor', { open: true });
    },
    act: idle,
  },
  {
    name: 'play.monitor.playing.axis-drag',
    path: PLAY,
    setup: async (step) => {
      await step('play', { on: true });
      await step('chain', { moduleIds: FILTERS });
      return step('monitor', { open: true });
    },
    act: axisDrag,
  },
  {
    name: 'play.monitor.playing.sweep',
    path: PLAY,
    setup: async (step) => {
      await step('play', { on: true });
      await step('chain', { moduleIds: FILTERS });
      return step('monitor', { open: true });
    },
    act: sweep,
  },
];
