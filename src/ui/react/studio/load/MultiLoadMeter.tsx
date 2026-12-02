/**
 * The view's load meter, one per view: in the multi view's shared header, or — where no header is
 * shared (single play, the `?multi=` grid) — in the play header (`place="play"`). The Studio meter's
 * twin for every stage at once: a flask in the header
 * halfway between the sound and the visuals (`loadHeadline`), and, tapped, a tab for each. The sound adds up what each stage's Orbiter weighs; the visuals
 * are measured live from the realm's frames. Read through `load.read`, the same capability the assistant
 * calls, so the two always say the same thing.
 */
import { useEffect, useState } from 'react';
import { Info } from 'lucide-react';
import { Button, LoadFlask, Popover, PopoverContent, PopoverTrigger, ScoreHeaderControl, Tabs, TabsContent, TabsList, TabsTrigger } from 'plantasia.space-design/react';

import { getT } from '../../../../i18n/index';
import { runPlay } from '../../engine/playCapabilities';
import type { RealmVisualReading } from '../../../../multi/realmVisualLoad';
import type { AudioDrops } from '../../../../audio/audioDrops';
import { usePortalContainer } from '../../PortalContainerProvider';
import { loadNote, loadWord } from './loadWords';
import { LoadSummary } from './LoadSummary';
import type { LoadReading, StagesLoad } from '../../../../multi/stagesLoad';
import { VISUAL_NOTE, VisualsTab, shown, slowNote } from './LoadMeter';

const tr = (key: string, defaultValue: string, options?: Record<string, unknown>) =>
  getT()(`studio.load.${key}`, { defaultValue, ...options }) as string;
const studioTr = (key: string, defaultValue: string, options?: Record<string, unknown>) =>
  getT()(`studio.load.${key}`, { defaultValue, ...options }) as string;

/** How often the meter reads: the Studio meter's pace for its visuals. */
const READ_MS = 1000;

interface Reading {
  summary: LoadReading | null;
  sound: StagesLoad | null;
  visuals: RealmVisualReading | null;
  /** The output's drops in the last minute; null where the browser counts none. */
  drops?: AudioDrops | null;
}

const ROW = { display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, minHeight: 22 } as const;
const FAINT = { fontSize: 12, opacity: 0.65 } as const;

/** What a reading shows: one that shows the same re-renders nothing. */
const shownReading = (reading: Reading | null, detail: boolean): string =>
  reading
    ? `${reading.summary?.step}|${Math.round(reading.summary?.total ?? 0)}#${shown(reading.visuals, detail)}#${detail ? `${reading.drops?.events ?? '-'}|${reading.drops?.ms ?? '-'}|${reading.visuals?.late ?? '-'}` : ''}#${reading.sound ? `${reading.sound.step}|${Math.round(reading.sound.total)}|${reading.sound.stages.map((stage) => `${stage.letter}:${stage.title}:${stage.load ? Math.round(stage.load.total) : '-'}`).join()}` : ''}`
    : '';

function useRealmLoad(detail: boolean): Reading | null {
  const [reading, setReading] = useState<Reading | null>(null);
  // Read again the moment the details open: closed, only what moves the flask was kept.
  useEffect(() => {
    const read = () => {
      const next = (runPlay('load.read', {}) as Reading | undefined) ?? null;
      setReading((prev) => (shownReading(next, detail) === shownReading(prev, detail) ? prev : next));
    };
    read();
    const timer = setInterval(read, READ_MS);
    return () => clearInterval(timer);
  }, [detail]);
  return reading;
}

/**
 * What the output actually did, beside the estimate: its drops in the last minute (clicks, crackles).
 * Where the browser does not count them, the frames that missed their turn: the closest sign of a page
 * too busy to keep up.
 */
function DropsRow({ drops, visuals }: { drops: AudioDrops | null | undefined; visuals: RealmVisualReading | null }) {
  if (drops) {
    return (
      <div style={{ ...ROW, justifyContent: 'space-between' }}>
        <span>{tr('drops', 'Audio drops')}</span>
        <span style={{ ...FAINT, fontVariantNumeric: 'tabular-nums' }}>
          {drops.events === 0
            ? tr('dropsNone', 'None in the last minute')
            : tr('dropsSome', '{{count}} in the last minute · {{ms}} ms', { count: drops.events, ms: drops.ms })}
        </span>
      </div>
    );
  }
  return (
    <div style={{ ...ROW, justifyContent: 'space-between' }}>
      <span>{tr('lateFrames', 'Late frames')}</span>
      <span style={{ ...FAINT, fontVariantNumeric: 'tabular-nums' }}>
        {visuals ? tr('lateFramesCount', '{{count}} in the last seconds', { count: visuals.late }) : tr('dropsUnread', 'Not counted in this browser')}
      </span>
    </div>
  );
}

/** Each stage's Orbiter with its own flask and word (one Orbiter alone: its flask, no list). */
function SoundTab({ sound, drops, visuals }: { sound: StagesLoad | null; drops: AudioDrops | null | undefined; visuals: RealmVisualReading | null }) {
  if (!sound) return <div style={{ fontSize: 13, opacity: 0.5 }}>{tr('noSound', 'No stage has a reading yet.')}</div>;
  const alone = sound.stages.length === 1;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ ...ROW, fontSize: 13 }}>
        <LoadFlask total={sound.total} step={sound.step} size={18} />
        <b>{loadWord(sound.step)}</b>
      </div>
      <DropsRow drops={drops} visuals={visuals} />
      {sound.unmeasured > 0 && (
        <div style={FAINT}>
          {sound.unmeasured === 1
            ? tr('unmeasuredOne', 'One stage has no reading, so it is not counted.')
            : tr('unmeasuredMany', '{{count}} stages have no reading, so they are not counted.', { count: sound.unmeasured })}
        </div>
      )}
      {!alone && sound.stages.map((stage) => (
        <div key={stage.letter} style={ROW}>
          <span style={{ ...FAINT, width: 12, fontVariantNumeric: 'tabular-nums' }}>{stage.letter}</span>
          <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {stage.title || tr('untitled', 'Untitled')}
          </span>
          {stage.load ? (
            <>
              <LoadFlask total={stage.load.total} step={stage.load.step} size={14} />
              <span style={{ width: 92 }}>{loadWord(stage.load.step)}</span>
            </>
          ) : (
            <span style={FAINT}>{tr('noReading', 'No reading')}</span>
          )}
        </div>
      ))}
    </div>
  );
}

export function MultiLoadMeter({ place = 'score' }: { place?: 'score' | 'play' }) {
  const portalContainer = usePortalContainer();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'sound' | 'visuals' | null>(null);
  const [hint, setHint] = useState(false);
  const reading = useRealmLoad(open);
  const sound = reading?.sound ?? null;
  const visual = reading?.visuals ?? null;
  const summary = reading?.summary ?? null;
  const empty = !summary;
  // A panel open on nothing closes with it, rather than coming back open when there is something again.
  useEffect(() => {
    if (empty) setOpen(false);
  }, [empty]);
  // Nothing to say yet: no stage with a reading and nothing drawing.
  if (empty) return null;
  // The headline is halfway between the two; the panel opens on the heavier of them.
  const visualLeads = visual !== null && (sound === null || visual.total > sound.total);
  const note = sound
    ? loadNote(summary!.step)
    : // Visuals alone. Light is light, however the frames arrive: "slowly" only explains a heavier reading.
      visual!.slow && summary!.step !== 'light' ? slowNote() : VISUAL_NOTE[summary!.step]();
  const top = { total: summary!.total, step: summary!.step, note };
  const topWord = loadWord(top.step);
  const label = tr('label', 'Load: {{word}}', { word: topWord });
  const shownTab = tab ?? (visualLeads ? 'visuals' : 'sound');
  const hintLabel = studioTr('about', 'About these readings');
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {place === 'play' ? (
          <Button variant="ghost" size="icon" aria-label={label} title={label}>
            <LoadFlask total={top.total} step={top.step} size={20} />
          </Button>
        ) : (
          <ScoreHeaderControl label={label}>
            <LoadFlask total={top.total} step={top.step} size={16} />
          </ScoreHeaderControl>
        )}
      </PopoverTrigger>
      {/* `dark` + the studio's portal surface: a Radix portal escapes the header's theme scope. In play,
          the voice's own portal carries the Orbiter's theme, as every play header menu does. */}
      <PopoverContent
        align="end"
        container={place === 'play' ? portalContainer : undefined}
        className={place === 'play' ? undefined : 'dark orb-studio__portal-surface'}
        style={{ width: 340, display: 'flex', flexDirection: 'column', gap: 18 }}
      >
        <LoadSummary total={top.total} step={top.step} word={topWord} note={top.note} />
        {/* Sound and visuals strain different parts of the device: a tab each, opened on the heavier. */}
        <Tabs value={shownTab} onValueChange={(next) => setTab(next as 'sound' | 'visuals')}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <TabsList>
              <TabsTrigger value="sound" style={{ gap: 8 }}>
                {sound && <LoadFlask total={sound.total} step={sound.step} size={14} />}
                {studioTr('sound', 'Sound')}
              </TabsTrigger>
              <TabsTrigger value="visuals" style={{ gap: 8 }}>
                {visual && <LoadFlask total={visual.total} step={visual.step} size={14} />}
                {studioTr('visuals', 'Visuals')}
              </TabsTrigger>
            </TabsList>
            {/* A tap, not a hover: it has to open on a phone. */}
            <Button variant="ghost" size="icon" className="orb-studio__icon-button" aria-label={hintLabel} title={hintLabel} aria-expanded={hint} onClick={() => setHint((on) => !on)}>
              <Info aria-hidden width={16} height={16} />
            </Button>
          </div>
          {hint && (
            <div style={{ fontSize: 12, lineHeight: 1.5, opacity: 0.65, paddingTop: 12 }}>
              {shownTab === 'sound'
                ? place === 'play'
                  ? tr('soundHintPlay', 'A guide, worked out from what the modules playing weigh. The audio drops are measured live on this device: each one is a click or a gap in the sound.')
                  : tr('soundHint', 'A guide: the Orbiters on the stages added up, each from what its modules weigh, kept with its release. The audio drops are measured live on this device.')
                : tr('visualHint', 'Measured live on this device, every stage together: the time it takes to draw a frame, and how many frames arrive. The × figures compare the modules with each other: × 2 is twice the work of × 1.')}
            </div>
          )}
          <TabsContent value="sound" style={{ paddingTop: 14 }}>
            <SoundTab sound={sound} drops={reading?.drops} visuals={visual} />
          </TabsContent>
          <TabsContent value="visuals" style={{ paddingTop: 14 }}>
            <VisualsTab visual={visual} />
          </TabsContent>
        </Tabs>
      </PopoverContent>
    </Popover>
  );
}
