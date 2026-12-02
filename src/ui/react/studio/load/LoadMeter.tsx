/**
 * The Orbiter's load meter: a flask in the Studio header that fills as modules are added, and what it
 * says when tapped. A guide to whether the sound plays smoothly on low and mid-range devices, not CPU
 * use. Words in the summary, numbers in the details. The visuals' load is its second row, read from how
 * fast this device is drawing; the header shows the heavier of the two, never a sum: they strain
 * different parts of the device.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Info } from 'lucide-react';
import { Button, LoadFlask, loadFlaskFill, Popover, PopoverContent, PopoverTrigger, Progress, Tabs, TabsContent, TabsList, TabsTrigger } from 'plantasia.space-design/react';

import { getT } from '../../../../i18n/index';
import { loadNote, loadWord } from './loadWords';
import { LoadSummary } from './LoadSummary';
import { MODULE_CATALOG } from '../../../../audio/modules/catalog';
import { orbiterLoad, type RackLike } from '../../../../audio/modules/moduleLoad';
import { LOAD_FULL, type LoadStep } from '../../../../audio/modules/loadSteps';
import { DRAW_PROBE_MS, createFrameSampler, type VisualLoad } from '../../../../visual/visualLoad';
import { HEAVIEST_VISUAL, REFERENCE_MODULE, visualWeight } from '../../../../visual/visualWeights';
import { SCENE_CATALOG } from '../../../../visual/scene/catalog';
import { useEngineScene } from '../../engine/EngineContext';
import type { SceneClock, SceneFrames } from '../../../../visual/scene/runtime';
import type { createStudioSession } from '../session/studioSession';

type Session = ReturnType<typeof createStudioSession>;

const tr = (key: string, defaultValue: string, options?: Record<string, unknown>) =>
  getT()(`studio.load.${key}`, { defaultValue, ...options }) as string;

const STEP_WORD: Record<LoadStep, () => string> = {
  light: () => loadWord('light'),
  medium: () => loadWord('medium'),
  heavy: () => loadWord('heavy'),
  tooHeavy: () => loadWord('tooHeavy'),
};

const STEP_NOTE: Record<LoadStep, () => string> = {
  light: () => loadNote('light'),
  medium: () => loadNote('medium'),
  heavy: () => loadNote('heavy'),
  tooHeavy: () => loadNote('tooHeavy'),
};

/** The visuals are read on this device, so their note speaks of it, not of other people's phones. */
export const VISUAL_NOTE: Record<LoadStep, () => string> = {
  light: () => tr('visualLightNote', 'The visuals use little of each frame on this device.'),
  medium: () => tr('visualMediumNote', 'The visuals use a good part of each frame on this device.'),
  heavy: () => tr('visualHeavyNote', 'The visuals use most of each frame on this device.'),
  tooHeavy: () => tr('visualTooHeavyNote', 'The visuals take more than a frame on this device. Fewer visuals keep them smooth here.'),
};

/** Frames arrive slowly, though drawing one is not what takes the time: taking a visual out may change nothing. */
export const slowNote = () => tr('visualSlowNote', 'Frames are arriving slowly on this device. It can be the visuals, or the device saving power or busy with something else.');

/** The Orbiter's load, recomputed only when its rack changes. */
export function useOrbiterLoad(session: Session) {
  const rack = useSyncExternalStore(session.docStore.subscribe, () => session.docStore.getSnapshot().doc.rack) as RackLike | undefined;
  return useMemo(() => orbiterLoad(rack), [rack]);
}

/** How often the visuals are read. */
const VISUAL_READ_MS = 1000;

/** What the Studio shows of the visuals: the reading, and which modules are drawing. */
export interface VisualReading extends VisualLoad {
  /** The modules drawing now (ids), and how many are switched on in all: past the budget, the rest wait. */
  modules: readonly string[];
  on: number;
}

/** What a reading shows closed (the flask) and open (its numbers): a reading that shows the same re-renders nothing. */
export const shown = (reading: VisualReading | null, detail: boolean): string => {
  if (!reading) return '';
  const flask = `${reading.step}|${reading.slow}|${Math.round(loadFlaskFill(reading.total) * 20)}`;
  return detail
    ? `${flask}|${reading.fps}|${reading.workMs?.toFixed(1)}|${reading.calls}|${reading.triangles}|${reading.on}|${reading.modules.join()}`
    : flask;
};

/**
 * The visuals' load on this device, or null while the scene is not drawing (hidden tab, 3D off, just
 * opened). It rides the scene's own frame clock: one callback that stores a number, and one frame in a
 * while timed to the end of its drawing. No loop of its own. `detail`: the numbers are on show.
 */
export function useVisualLoad(detail = false): VisualReading | null {
  const scene = useEngineScene();
  const [load, setLoad] = useState<VisualReading | null>(null);
  const wantsDetail = useRef(detail);
  wantsDetail.current = detail;
  useEffect(() => {
    const sampler = createFrameSampler();
    const onFrame = (clock: SceneClock) => sampler.push(clock.dtSec * 1000, clock.nowSec * 1000);
    const probe = { everyMs: DRAW_PROBE_MS, onDraw: sampler.draw };
    let frames: SceneFrames | null = null;
    const hold = (next: SceneFrames | null) => {
      frames?.removeRenderCallback(onFrame);
      frames?.setDrawProbe?.(null);
      frames = next;
      frames?.addRenderCallback(onFrame);
      frames?.setDrawProbe?.(probe);
    };
    const read = () => {
      // The scene may be built after the Studio opens: look for its clock until it is there.
      const now = scene.frames();
      if (now !== frames) {
        sampler.reset();
        hold(now);
      }
      const reading = document.hidden ? null : sampler.read(performance.now());
      const drawing = reading && scene.drawing();
      const next = reading && { ...reading, modules: drawing?.modules ?? [], on: drawing?.on ?? 0 };
      setLoad((prev) => (shown(next, wantsDetail.current) === shown(prev, wantsDetail.current) ? prev : next));
    };
    read();
    const timer = setInterval(read, VISUAL_READ_MS);
    return () => {
      clearInterval(timer);
      hold(null);
    };
  }, [scene]);
  return load;
}

/** A module weighing less than this is not named: it is 3 % of the limit. */
const MENTION = 3;

const partName = (moduleId: string) => MODULE_CATALOG.get(moduleId)?.manifest.type ?? moduleId;

const ROW = { display: 'flex', alignItems: 'center', gap: 12 } as const;
const FAINT = { fontSize: 12, opacity: 0.65, fontVariantNumeric: 'tabular-nums' } as const;
const HINT = { fontSize: 12, lineHeight: 1.5, opacity: 0.65 } as const;
const BAR = { height: 3 } as const;
const thousands = (count: number) => (count >= 10000 ? `${Math.round(count / 1000)}k` : String(count));

const visualName = (moduleId: string) => SCENE_CATALOG.get(moduleId)?.manifest.type ?? moduleId;
/** A weight next to the reference module's: "× 4", "× 0.3", and "< × 0.1" for what the measure cannot tell from nothing. */
const timesReference = (weight: number) => (weight < 0.1 ? '< × 0.1' : `× ${weight >= 10 ? Math.round(weight) : Number(weight.toFixed(1))}`);

/** The modules drawing, heaviest first, each next to the reference module. */
function VisualParts({ modules }: { modules: readonly string[] }) {
  const parts = useMemo(() => {
    const byModule = new Map<string, { moduleId: string; count: number; weight: number }>();
    for (const moduleId of modules) {
      const part = byModule.get(moduleId) ?? { moduleId, count: 0, weight: visualWeight(moduleId) ?? 0 };
      part.count += 1;
      byModule.set(moduleId, part);
    }
    return [...byModule.values()].sort((a, b) => b.weight * b.count - a.weight * a.count);
  }, [modules]);
  if (parts.length === 0) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 4 }}>
      <div style={{ fontSize: 11, opacity: 0.45 }}>
        {tr('visualParts', 'What is drawing, compared ({{reference}} = × 1)', { reference: visualName(REFERENCE_MODULE) })}
      </div>
      {parts.map((part) => (
        <div key={part.moduleId} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>{visualName(part.moduleId)}{part.count > 1 ? ` ×${part.count}` : ''}</span>
            <span style={{ opacity: 0.65, fontVariantNumeric: 'tabular-nums' }}>{timesReference(part.weight)}</span>
          </div>
          <Progress value={Math.min(100, (part.weight / HEAVIEST_VISUAL) * 100)} style={BAR} />
        </div>
      ))}
    </div>
  );
}

/** The visuals' tab: what the scene takes of a frame on this device, and the numbers behind it. */
export function VisualsTab({ visual }: { visual: VisualReading | null }) {
  if (!visual) return <div style={{ fontSize: 13, opacity: 0.5 }}>{tr('notDrawing', 'Nothing is drawing now.')}</div>;
  const waiting = visual.on - visual.modules.length;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
      <div style={ROW}>
        <LoadFlask total={visual.total} step={visual.step} size={18} />
        <b>{STEP_WORD[visual.step]()}</b>
        {visual.share !== null && (
          <span style={{ marginLeft: 'auto', ...FAINT }}>{tr('share', '{{percent}} % of a frame', { percent: Math.round(visual.share * 100) })}</span>
        )}
      </div>
      <div style={{ ...ROW, justifyContent: 'space-between', ...FAINT }}>
        <span>{tr('fps', '{{fps}} fps', { fps: visual.fps })}</span>
        {visual.workMs !== null && <span>{tr('workMs', '{{ms}} ms to draw a frame', { ms: visual.workMs.toFixed(1) })}</span>}
      </div>
      {/* Counted on the timed frame: where frames are not timed, there is nothing to show, not a zero. */}
      {visual.workMs !== null && (
        <div style={{ ...ROW, justifyContent: 'space-between', ...FAINT }}>
          <span>{tr('calls', '{{count}} draw calls', { count: visual.calls })}</span>
          <span>{tr('triangles', '{{count}} triangles', { count: thousands(visual.triangles) })}</span>
        </div>
      )}
      <div style={FAINT}>
        {waiting > 0
          ? tr('drawingSome', '{{drawing}} of {{on}} visual modules drawing.', { drawing: visual.modules.length, on: visual.on })
          : visual.modules.length === 0
            ? tr('drawingNone', 'No visual module is drawing: this is the scene alone.')
            : visual.modules.length === 1
              ? tr('drawingOne', 'One visual module drawing.')
              : tr('drawingAll', '{{count}} visual modules drawing.', { count: visual.modules.length })}
      </div>
      <VisualParts modules={visual.modules} />
    </div>
  );
}

export function LoadMeter({ session }: { session: Session }) {
  const load = useOrbiterLoad(session);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'sound' | 'visuals' | null>(null);
  const [hint, setHint] = useState(false);
  const visual = useVisualLoad(open);
  const word = STEP_WORD[load.step]();
  // The header and the summary show the heavier of the two.
  const visualLeads = visual !== null && visual.total > load.total;
  const top = visualLeads
    ? { total: visual.total, step: visual.step, note: visual.slow ? slowNote() : VISUAL_NOTE[visual.step]() }
    : { total: load.total, step: load.step, note: STEP_NOTE[load.step]() };
  const topWord = STEP_WORD[top.step]();
  const label = visualLeads
    ? tr('visualLabel', 'Visual load: {{word}}', { word: topWord })
    : tr('label', 'Sound load: {{word}}', { word });
  // Only what is worth a change: the player and the channels are plumbing, never a choice.
  const most = load.parts.filter((part) => part.weight >= MENTION).slice(0, 4);
  // Opened on the heavier of the two, until a tab is picked.
  const shownTab = tab ?? (visualLeads ? 'visuals' : 'sound');
  const hintLabel = tr('about', 'About these readings');
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="orb-studio__icon-button"
          aria-label={label}
          title={label}
        >
          <LoadFlask total={top.total} step={top.step} size={22} />
        </Button>
      </PopoverTrigger>
      {/* `dark` + the studio's portal surface: a Radix portal escapes the dock's theme scope. */}
      <PopoverContent align="end" className="dark orb-studio__portal-surface" style={{ width: 340, display: 'flex', flexDirection: 'column', gap: 18 }}>
        <LoadSummary total={top.total} step={top.step} word={topWord} note={top.note} />
        {/* Sound and visuals strain different parts of the device: a tab each, opened on the heavier. */}
        <Tabs value={shownTab} onValueChange={(next) => setTab(next as 'sound' | 'visuals')}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <TabsList>
            <TabsTrigger value="sound" style={{ gap: 8 }}>
              <LoadFlask total={load.total} step={load.step} size={14} />
              {tr('sound', 'Sound')}
            </TabsTrigger>
            <TabsTrigger value="visuals" style={{ gap: 8 }}>
              {visual && <LoadFlask total={visual.total} step={visual.step} size={14} />}
              {tr('visuals', 'Visuals')}
            </TabsTrigger>
          </TabsList>
            {/* What a reading is and is not, one tap away: the popover keeps to the readings. A tap, not a hover: it has to open on a phone. */}
            <Button variant="ghost" size="icon" className="orb-studio__icon-button" aria-label={hintLabel} title={hintLabel} aria-expanded={hint} onClick={() => setHint((on) => !on)}>
              <Info aria-hidden width={16} height={16} />
            </Button>
          </div>
          {hint && (
            <div style={{ ...HINT, paddingTop: 12 }}>
              {shownTab === 'sound'
                ? tr('soundHint', 'A guide, worked out from what each module weighs. It is not a live reading of this device.')
                : visual?.workMs == null
                  ? tr('visualHintFrames', 'Measured live on this device: how many frames it draws a second. The × figures compare the modules with each other: × 2 is twice the work of × 1.')
                  : tr('visualHint', 'Measured live on this device: the time it takes to draw a frame. The × figures compare the modules with each other: × 2 is twice the work of × 1.')}
            </div>
          )}
          <TabsContent value="sound" style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 14 }}>
            <div style={{ ...ROW, fontSize: 13 }}>
              <LoadFlask total={load.total} step={load.step} size={18} />
              <b>{word}</b>
              <span style={{ marginLeft: 'auto', ...FAINT }}>{tr('ofLimit', '{{percent}} % of the limit', { percent: Math.round((load.total / LOAD_FULL) * 100) })}</span>
            </div>
            {most.length === 0 && <div style={{ fontSize: 13, opacity: 0.65 }}>{tr('nothingHeavy', 'Nothing heavy in this Orbiter.')}</div>}
            {most.length > 0 && <div style={{ fontSize: 11, opacity: 0.45 }}>{tr('weighsMost', 'What weighs the most in the sound (% of the limit)')}</div>}
            {most.map((part) => {
              const share = Math.min(100, Math.round((part.weight / LOAD_FULL) * 100));
              return (
                <div key={part.moduleId} style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 13 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>{partName(part.moduleId)}{part.count > 1 ? ` ×${part.count}` : ''}</span>
                    <span style={{ opacity: 0.65, fontVariantNumeric: 'tabular-nums' }}>{share} %</span>
                  </div>
                  <Progress value={share} style={BAR} />
                </div>
              );
            })}
          </TabsContent>
          <TabsContent value="visuals" style={{ paddingTop: 14 }}>
            <VisualsTab visual={visual} />
          </TabsContent>
        </Tabs>
      </PopoverContent>
    </Popover>
  );
}
