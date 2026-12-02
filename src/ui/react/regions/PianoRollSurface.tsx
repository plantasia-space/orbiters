/**
 * @file src/ui/react/regions/PianoRollSurface.tsx
 * @description The instrument's surface for a `notes` instrument with no generator: the design
 * library's PianoRoll over the focused dimension's clip.
 *
 * The clip is the rack's (`sound.clip`). In the Studio an edit goes into the rack it saves, a
 * gesture's previews then its commit, one undo step (the stage's `setClip`), and the voice plays
 * what the rack then holds; in play, an edit goes into the running voice for the session. Either
 * way the voice plays the clip on the audio thread, from the transport's beat (clipPlayer.ts).
 *
 * The Envelopes tab edits the dimension's automation: drawn or recorded moves of its X / Y / Z axes
 * and its first line of toggles, played from the beat as a source below a hand (automationPlayer.ts).
 * It is play state, like the axes: kept for the session, never in the rack.
 *
 * The playhead is where the player is in the clip (`clipPositionAt`: from its launch, then round its
 * loop), shown only while the clip in the roll is the one that plays. The roll
 * reads it itself (`readPosition`: every frame playing, ten times a second stopped), so the position
 * re-renders nothing here: this surface renders only when the transport starts or stops, or the bar
 * or the tempo changes.
 * A key tap or a note press sounds through the note router like a key on Keys (`surfaceNotes`). The
 * Orbiter's key and scale shade the rows (read only: the header's key menu owns them).
 *
 * Over a World dimension's clips its title row says which clip it edits ("EW:I · Clip 1"), and its
 * toolbar ends with the Clips panel's fold: the same panel as Jamming's, shown under the roll (as wide
 * as it), where a double click on another clip opens that one here. Not on a phone: there the panel is
 * Jamming's only.
 *
 * Over a track it is the same editor: the same zoom, loop and seek rows on every tab, the waveform in
 * place of the note grid on its Audio tab, and Envelopes the same lanes, tools and Arm over the
 * waveform dimmed (trackEditor.tsx). Everything there is timed by the track's own beats (from its grid
 * marker, at its native tempo), and the loop is the track's.
 */
import * as React from 'react';
import { PianoRoll, SurfaceTitleRow, type AutomationControl, type AutomationLaneValue, type ClipNote as EditorNote, type PianoRollTab } from 'plantasia.space-design/react/timeline';
import { ModuleArmButton, ModulePowerButton } from 'plantasia.space-design/react/module-components';

import { useEngineDeck, useEngineDims, useEngineModules, useEngineVoiceId } from '../engine/EngineContext';
import { getT } from '../../../i18n/index';

const tr = (key: string, defaultValue: string, options?: Record<string, unknown>) =>
  (getT()(`playback.${key}`, { defaultValue, ...options }) as string) || defaultValue.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(options?.[k] ?? ''));
import { useTrackEditor, type TrackEditor } from './trackEditor';
import { tonalityIntervals } from '../../../sync/tonality';
import { AUDITION_SOURCE, emitSurfaceNote } from '../../../input/surfaceNotes';
import { DEFAULT_CLIP_LOOP } from '../../../rack/constants';
import { clipAt, clipLabel, clipPositionAt, editPlaceOf, type NoteClipSet } from '../../../rack/clipSet';
import type { Clip, ClipNote, NoteClip } from '../../../rack/types';
import type { AutomationAddress } from '../../../audio/modules/automationPlayer';
import { AXIS_KEYS } from '../../../rack/constants';
import { useStageSlots } from './stageSlots';
import { useInstrument, useSlotPower } from './generatorSlot';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { armControl, isArmed, useRec, useRecFocus } from './useRec';
import { useStageSize } from './stageSize';
import { useKitNames } from './useKeyNames';
import { defineDeckView, deckViewKey, useDeckView } from './deckView';
import { ClipDock, ClipsFold } from './ClipDock';
import { clipLaneLabel, useClipsFolded } from './useClipGrid';
import { editingContext } from './editingContext';
import { isAutofocusEnabled } from '../../../input/midi/midiControlSettings';
import { heardBeats } from '../../../voice/recParts';

// What the roll shows on a deck everyone watches: its tab (Notes or Audio · Envelopes), and the lane
// the Envelopes tab draws. A room shares both.
const ROLL_TAB = defineDeckView('roll-tab', (value) => value === 'notes' || value === 'envelopes');
const ROLL_LANE = defineDeckView('roll-lane', (value) => /^(axis|toggle:\d+):[a-z]$/.test(value));

const toEditor = (note: ClipNote): EditorNote => ({ ...note, muted: note.muted === true });
const toRack = ({ muted, ...note }: EditorNote): ClipNote => (muted ? { ...note, muted: true } : note);

/** What the roll shows: the focused dimension's set, the place it edits, and that place's clip. */
interface ShownClip {
  dimensionId: string | null;
  set: NoteClipSet | null;
  place: number;
  clip: NoteClip | null;
}

/**
 * The focused dimension's clip in the roll: the one picked to edit (a double click on its pad, or the
 * first edit of the one it showed), else the playing one. Re-read when the voice's chains (and clips)
 * change or the focus moves.
 */
function useClip(): ShownClip {
  const dims = useEngineDims();
  const modules = useEngineModules();
  const read = React.useCallback((): ShownClip => {
    const dimensionId = dims.active();
    if (!dimensionId) return { dimensionId, set: null, place: 0, clip: null };
    const set = modules.getClips(dimensionId);
    const place = modules.getOpenClip(dimensionId) ?? editPlaceOf(set);
    return { dimensionId, set, place, clip: clipAt(set, place) };
  }, [dims, modules]);
  const [state, setState] = React.useState(read);
  React.useEffect(() => {
    const update = () => setState((was) => {
      const next = read();
      return was.dimensionId === next.dimensionId && was.set === next.set && was.place === next.place ? was : next;
    });
    update();
    const offDims = dims.subscribe(update);
    const offModules = modules.subscribe(update);
    return () => {
      offDims();
      offModules();
    };
  }, [dims, modules, read]);
  return state;
}

interface RollTransport {
  running: boolean;
  bar: { n: number; d: number };
  /** The rate the beats really run at (a track deck off its tempo runs at the track's). */
  bpm: number;
}

/** How often the roll reads the transport's state (running, the meter, the tempo): not a picture, so not the screens' frame rate. */
const TRANSPORT_READ_MS = 110;

/** What of the transport the roll renders with: a new value only when one of these changes. */
function useRollTransport(modules: ReturnType<typeof useEngineModules>): RollTransport | null {
  const [state, setState] = React.useState<RollTransport | null>(null);
  React.useEffect(() => {
    const take = () => {
      const time = modules.musicalTime();
      const next = time ? { running: time.running, bar: time.bar, bpm: Math.round(time.beatsPerSec * 6000) / 100 } : null;
      setState((was) => (
        was && next && was.running === next.running && was.bar.n === next.bar.n && was.bar.d === next.bar.d && was.bpm === next.bpm
          ? was
          : next
      ));
    };
    take();
    const timer = setInterval(take, TRANSPORT_READ_MS);
    return () => clearInterval(timer);
  }, [modules]);
  return state;
}

let nextNoteId = 0;

/** The least grid the roll is given (the lib's own floor): four rows, a short box's last resort. */
const MIN_GRID_HEIGHT = 48;
/**
 * The least grid the roll keeps with the Clips panel under it: the roll stays the editor, so below
 * this the panel's scene rows scroll instead.
 */
const MIN_GRID_HEIGHT_OVER_CLIPS = 160;

/**
 * The roll's grid as tall as its box leaves it. The play frame gives the surface its box; the roll's
 * rows around the grid (tabs, rulers, lanes, toolbar) and what stands under the roll in the box (the
 * Clips panel) keep their height, so whatever they are taller or shorter than the box is the grid's
 * to give up or take. Reads the box and what is in it only, never the rows around the panel. Every row stays at every
 * size: only the grid gives way, down to its least.
 */
function useBoxGridHeight(box: React.RefObject<HTMLDivElement | null>, shown: boolean, under: boolean): { gridHeight: number | undefined; clipsRoom: number | undefined } {
  const [height, setHeight] = React.useState<number | undefined>(undefined);
  // The most the Clips section's rows may take: what the box leaves once the roll keeps its least grid.
  const [clipsRoom, setClipsRoom] = React.useState<number | undefined>(undefined);
  const heightRef = React.useRef<number | undefined>(undefined);
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver !== 'function') return;
    const fit = () => {
      const roll = el.querySelector<HTMLElement>('[data-slot="piano-roll"]');
      if (!roll || !el.clientHeight) return;
      // Everything in the box, margins too: the roll, and what stands under it (the Clips section,
      // as tall as the player sized it).
      let held = 0;
      for (const child of el.children) {
        const part = child as HTMLElement;
        const look = getComputedStyle(part);
        // The drawn height, fractions too: the roll's rows are not whole pixels, and summing rounded
        // heights left the roll a pixel past its box, which drew a scrollbar for nothing.
        held += part.getBoundingClientRect().height + (parseFloat(look.marginTop) || 0) + (parseFloat(look.marginBottom) || 0);
      }
      const was = heightRef.current;
      // The grid as the roll drew it (a frame may still show the one before what was passed). Only the
      // notes grid is the grid height itself: a source's body and the Envelopes plot also take the
      // selection bar's row, so on those tabs the height passed is what the roll was given.
      const drawn = roll.querySelector<HTMLElement>('[data-slot="piano-roll-grid"]')?.offsetHeight;
      const now = drawn || (was ?? (roll.dataset.compact ? 352 : 288));
      const want = Math.floor(now + el.clientHeight - held);
      const dock = under ? el.querySelector<HTMLElement>('[data-slot="bottom-dock"]') : null;
      const body = dock?.querySelector<HTMLElement>('[data-slot="bottom-dock-body"]');
      if (dock && body) {
        const room = Math.floor(el.clientHeight - (roll.offsetHeight - now) - MIN_GRID_HEIGHT_OVER_CLIPS - (held - roll.offsetHeight - body.offsetHeight));
        const fits = Math.max(0, room);
        setClipsRoom((was) => (was !== undefined && Math.abs(was - fits) < 2 ? was : fits));
      }
      // Over the Clips section the roll keeps its MIN_GRID_HEIGHT_OVER_CLIPS through the section's
      // largest size (`clipsRoom`); in a box too short even for the section's least size it gives way
      // like any roll, to the lib's floor.
      const next = Math.max(MIN_GRID_HEIGHT, want);
      // Grow only by whole steps (a pixel of slack is no reason to redraw); shrink always, so the
      // roll is never taller than its box.
      if (was !== undefined && next >= was && next - was < 2) return;
      heightRef.current = next;
      setHeight(next);
    };
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    for (const child of el.children) observer.observe(child);
    fit();
    return () => observer.disconnect();
  }, [box, shown, under]);
  return { gridHeight: height, clipsRoom };
}

const NO_CONTROLS: readonly string[] = [];

const percent = (v: number) => `${Math.round(v * 100)} %`;

/** What the Envelopes tab automates: the dimension's axes and its first line of toggles, by the author's names. */
function automationControls(names: Readonly<Partial<Record<string, string>>>, toggleNames: Readonly<Partial<Record<string, string>>>): AutomationControl[] {
  return [
    ...AXIS_KEYS.map((axis): AutomationControl => ({ id: `axis:${axis}`, label: names[axis] ? `${names[axis]} (${axis.toUpperCase()})` : `Axis ${axis.toUpperCase()}`, group: 'Axes', format: percent })),
    ...AXIS_KEYS.map((axis): AutomationControl => ({ id: `toggle:0:${axis}`, label: toggleNames[axis] ? `${toggleNames[axis]} (${axis.toUpperCase()})` : `Toggle ${axis.toUpperCase()}`, group: 'Toggles', binary: true })),
  ];
}

/** The editor over a track: its Audio tab, then Envelopes. */
export type Surfaces = React.ComponentProps<typeof PianoRoll>['surfaces'];

export function TrackRollSurface({ surfaces }: { surfaces?: Surfaces } = {}) {
  return <PianoRollSurface track={useTrackEditor()} surfaces={surfaces} />;
}

export function PianoRollSurface({ track, surfaces }: { track?: TrackEditor; surfaces?: Surfaces } = {}) {
  const audio = !!track;
  const shown = useClip();
  const { dimensionId, clip } = shown;
  // Before a kit its rows read as its sounds, and the roll folds to them; before a synth, as notes.
  const kit = useKitNames(dimensionId ?? undefined);
  const modules = useEngineModules();
  const slots = useStageSlots();
  const voice = useEngineVoiceId();
  const narrow = useStageSize().w === 'narrow';
  const transport = useRollTransport(modules);
  const surfaceRef = React.useRef<HTMLDivElement>(null);
  // A World dimension's clips: the roll names the one it edits and offers the Clips panel, under it.
  const lane = !audio && dimensionId ? clipLaneLabel(dimensionId) : null;
  const clipsFolded = useClipsFolded(true);
  // The instrument's power, in the title row's left corner as every surface's module's, then the Arm.
  const instrument = useInstrument();
  const power = useSlotPower(instrument?.dimensionId, instrument?.slot);
  const instrumentName = instrument ? MODULE_CATALOG.get(instrument.slot.moduleId)?.manifest?.type ?? 'Instrument' : null;
  // On a phone the roll is the editor only: the Clips panel stays Jamming's (the two together are too much there).
  const clipsOffered = lane !== null && !narrow;
  const clipsShown = clipsOffered && !clipsFolded;
  const { gridHeight, clipsRoom } = useBoxGridHeight(surfaceRef, dimensionId !== null || !!track, clipsShown);
  // What the roll edits, named as every surface names it (its body's glyph, "EW:I"), then the clip.
  const context = lane ? editingContext(dimensionId) : null;
  const caption = context && shown.set && shown.clip ? `${context.text} · ${clipLabel(shown.set, shown.place)}` : undefined;

  // The Orbiter's key and scale shade the rows.
  const deck = useEngineDeck();
  const readScale = React.useCallback(() => {
    const scale = tonalityIntervals(deck.read().tonality);
    return scale ? { root: scale.root, intervals: [...scale.intervals] } : null;
  }, [deck]);
  const [scale, setScale] = React.useState(readScale);
  React.useEffect(() => deck.subscribe((reason) => {
    if (reason === 'tonality') setScale(readScale());
  }), [deck, readScale]);

  const loop = track?.loop ?? { start: clip?.loopStart ?? DEFAULT_CLIP_LOOP.loopStart, length: clip?.loopLength ?? DEFAULT_CLIP_LOOP.loopLength };
  const notes = React.useMemo(() => (clip?.notes ?? []).map(toEditor), [clip]);
  // The playhead, read by the roll every frame: where the player is in the clip at the voice's beat as
  // it is heard (the output's latency later, as the Drums surface reads it). None over a clip that
  // doesn't play (another place plays, or none).
  const shownRef = React.useRef(shown);
  shownRef.current = shown;
  const readPosition = React.useCallback(() => {
    const time = modules.musicalTime();
    if (!time) return null;
    // Over a track: where the track is, in its beats (its playhead already wraps with its loop).
    if (audio) return time.source ? Math.max(0, time.source.beats) : null;
    const { set, place, clip: playing } = shownRef.current;
    if (!set || !playing || set.playing !== place) return null;
    const heard = time.running ? heardBeats(time.beats, time) : time.beats;
    return clipPositionAt(playing, set.launched, Math.max(0, heard)).beat;
  }, [modules, audio]);

  const source = React.useMemo(() => (track
    ? { label: (getT()('playback.audio', { defaultValue: 'Audio' }) as string) || 'Audio', body: track.body, toolbar: track.toolbar, backdrop: track.waveform }
    : undefined), [track?.body, track?.toolbar, track?.waveform]); // eslint-disable-line react-hooks/exhaustive-deps
  const [shownTab, setTab] = useDeckView(voice, deckViewKey(ROLL_TAB, dimensionId));
  const tab: PianoRollTab = shownTab === 'envelopes' ? 'envelopes' : 'notes';

  // An edit: the rack in the Studio (a gesture's previews, then its commit), else the voice.
  // A gesture keeps the place it began on: a clip launched mid-drag never takes the rest of it.
  // (A gesture left without a commit lets go once another clip is opened.)
  const gesturePlace = React.useRef<{ dimensionId: string; open: number | null; place: number } | null>(null);
  const write = React.useCallback((next: Clip, commit: boolean) => {
    if (!dimensionId) return;
    const open = modules.getOpenClip(dimensionId);
    const pinned = gesturePlace.current;
    const held = pinned && pinned.dimensionId === dimensionId && pinned.open === open ? pinned.place : null;
    // The clip picked to edit (a double click on its pad, or one edited before), else the playing one.
    const place = held ?? open ?? editPlaceOf(modules.getClips(dimensionId));
    gesturePlace.current = commit ? null : { dimensionId, open, place };
    if (slots?.setClip) slots.setClip(dimensionId, next, commit, place);
    else modules.editClip(dimensionId, next, { held: !commit, place });
    // The clip the roll followed, once edited, is the one it stays on: a scene launched next never
    // swaps it under the hand.
    if (open === null && commit) modules.openClip(dimensionId, place);
  }, [dimensionId, slots, modules]);
  const withNotes = (next: EditorNote[]): Clip => ({ notes: next.map(toRack), loopStart: loop.start, loopLength: loop.length });
  const withLoop = (next: { start: number; length: number }): Clip => ({ notes: clip?.notes ?? [], loopStart: next.start, loopLength: next.length });

  // A key tap or a note press: a live note through the router, like Keys.
  const auditioning = React.useRef(new Map<number, string>());
  const audition = React.useCallback((pitch: number, velocity: number, on: boolean) => {
    const held = auditioning.current.get(pitch);
    if (held) {
      auditioning.current.delete(pitch);
      emitSurfaceNote({ type: 'off', id: held, pitch, velocity: 0, time: 0, source: AUDITION_SOURCE, voiceId: voice });
    }
    if (!on) return;
    const id = `pr${++nextNoteId}`;
    auditioning.current.set(pitch, id);
    emitSurfaceNote({ type: 'on', id, pitch, velocity: velocity / 127, time: 0, source: AUDITION_SOURCE, voiceId: voice });
  }, [voice]);
  React.useEffect(() => () => {
    for (const pitch of [...auditioning.current.keys()]) audition(pitch, 0, false);
  }, [audition]);

  // The automation of this dimension, and which of its controls a take is writing.
  const readAutomation = React.useCallback(() => ({
    lanes: dimensionId ? modules.getAutomation(dimensionId) : {},
    recording: modules.automationRecording(),
    axes: dimensionId ? modules.getAxes()[dimensionId] : undefined,
  }), [dimensionId, modules]);
  const [automation, setAutomation] = React.useState(readAutomation);
  React.useEffect(() => {
    const update = () => setAutomation(readAutomation());
    update();
    return modules.subscribe(update);
  }, [modules, readAutomation]);
  const controls = React.useMemo(() => automationControls(automation.axes?.names ?? {}, automation.axes?.toggleNames?.[0] ?? {}), [automation.axes]);
  // The block's title names its one surface; when the views (Audio · Envelopes) show, they already say
  // "Audio", so a lone title with the same word only repeats it beside them.
  const envelopeControls = dimensionId ? controls : [];
  const lone = surfaces && surfaces.options.length < 2 ? surfaces.options[0] : undefined;
  const title = lone && source && envelopeControls.length > 0 && lone.label === source.label ? undefined : surfaces;
  const [shownLane, setTarget] = useDeckView(voice, deckViewKey(ROLL_LANE, dimensionId));
  const target = shownLane ?? 'axis:x';
  // REC: what is armed here (the notes into the playing clip, the controls a hand moves into their
  // envelopes), and the module shown, which REC arms when nothing is (a track has only envelopes).
  const rec = useRec(modules);
  const notesArm = dimensionId ? { kind: 'notes' as const, dimensionId } : null;
  const envelopesArm = dimensionId ? { kind: 'envelopes' as const, dimensionId } : null;
  useRecFocus(tab === 'envelopes' || track ? envelopesArm : notesArm, modules);
  const armed = { notes: isArmed(rec, notesArm), envelopes: isArmed(rec, envelopesArm) };
  // Autofocus (the MIDI setting, as a control MIDI moves brings its dimension into view): a control a
  // take starts writing here is shown, its lane on the Envelopes tab, the latest when several start.
  const recordingNow = armed.envelopes ? automation.recording : NO_CONTROLS;
  const wasRecording = React.useRef<readonly string[]>(NO_CONTROLS);
  React.useEffect(() => {
    const joined = recordingNow.filter((address) => !wasRecording.current.includes(address));
    wasRecording.current = recordingNow;
    if (!joined.length || !isAutofocusEnabled()) return;
    setTarget(joined[joined.length - 1]);
    if (tab !== 'envelopes') setTab('envelopes');
  }, [recordingNow]); // eslint-disable-line react-hooks/exhaustive-deps
  // A track shows with no dimension in focus too (its Audio tab); Envelopes needs one to automate.
  // This surface owns the title row for the roll kinds: in the roll's first row while a roll draws,
  // on its own when none does, so another surface can still be picked.
  if (!dimensionId && !track) return surfaces ? <SurfaceTitleRow className="orbiters-react-ui__playback-tabs" slot="playback-title" surfaces={surfaces} /> : null;
  const running = !!transport?.running;
  // One Arm for the roll (its notes and envelopes arm together), in its title row's left corner, as every
  // module's beside its power, from what the roll reads already. Over a track it arms the envelopes.
  const rollArm = track ? envelopesArm : notesArm;
  const arm = rollArm ? armControl(rollArm, track ? armed.envelopes : armed.notes, rec.on, running, modules) : null;
  const armHint = arm?.armed ? 'Disarm' : track
    ? 'Arm: with REC on and playing, the controls you move are recorded into their envelopes'
    : 'Arm: with REC on and playing, the notes you play and the controls you move are recorded here';
  return (
    <div ref={surfaceRef} className={`orbiters-react-ui__piano-roll-surface${instrumentName && !power.on ? ' is-off' : ''}`}>
      <PianoRoll
        surfaces={title}
        caption={caption}
        captionIcon={context?.icon}
        toolbarEnd={clipsOffered ? <ClipsFold underRoll /> : undefined}
        notes={notes}
        onNotesChange={(next) => write(withNotes(next), false)}
        onNotesCommit={(next) => write(withNotes(next), true)}
        loop={loop}
        onLoopChange={(next) => (track ? track.setLoop(next, false) : write(withLoop(next), false))}
        onLoopCommit={(next) => (track ? track.setLoop(next, true) : write(withLoop(next), true))}
        loopActive={track ? track.loopActive : undefined}
        onLoopToggle={track?.toggleLoop}
        onSeek={track?.seek}
        length={track?.length}
        readPosition={transport ? readPosition : undefined}
        playing={running}
        bpm={transport?.bpm}
        scale={scale}
        keyNames={kit.keyNames}
        kitKeys={kit.kitKeys}
        beatsPerBar={transport?.bar ? (transport.bar.n / transport.bar.d) : 4}
        onAudition={audition}
        makeNoteId={() => `n${Date.now().toString(36)}${(nextNoteId++).toString(36)}`}
        compact={narrow}
        gridHeight={gridHeight}
        surface="clear"
        source={source}
        tab={tab}
        onTabChange={setTab}
        automationControls={envelopeControls}
        automation={automation.lanes as Record<string, AutomationLaneValue>}
        onAutomationChange={(id, lane) => { if (dimensionId) modules.setAutomationLane(dimensionId, id as AutomationAddress, lane, { held: true }); }}
        onAutomationCommit={(id, lane) => { if (dimensionId) modules.setAutomationLane(dimensionId, id as AutomationAddress, lane); }}
        automationTarget={target}
        onAutomationTargetChange={setTarget}
        armed={armed}
        recording={rec.on}
        recordingControls={automation.recording}
        headStart={instrumentName || arm ? (
          <span className="orbiters-react-ui__playback-tabs-start">
            {instrumentName && (
              <ModulePowerButton
                on={power.on}
                onToggle={power.toggle}
                label={instrumentName}
                hint={power.on
                  ? tr('instrumentOff', 'Off: {{name}} rests, silent', { name: instrumentName })
                  : tr('instrumentOn', 'On: {{name}} plays', { name: instrumentName })}
              />
            )}
            {arm && <ModuleArmButton {...arm} hint={armHint} />}
          </span>
        ) : undefined}
      />
      {clipsShown && <ClipDock underRoll room={clipsRoom} />}
    </div>
  );
}
