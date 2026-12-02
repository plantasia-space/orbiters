/**
 * @file src/ui/react/regions/KeysSurface.tsx
 * @description The instrument's surface for a `notes` instrument with no generator: the design
 * library's Keys, to play live by finger, mouse or computer keyboard.
 *
 * Keys only reports; each note goes out through `surfaceNotes` for the note router to sound. While
 * it is on screen it claims its computer keys from the app's shortcuts (`claimKeys`, the shared shortcuts), so a
 * note never switches the panel away. On the Keys tab Esc gives the letters back to the shortcuts and
 * a press on the keys (or the head's button) takes them again; the head says which ({@link useKeysLetters}). On a phone it is one octave that fills the width, with keys
 * tall enough for fingers. The Orbiter's key and scale mark the keys that are in it. With several Orbiters on screen only the focused one plays from the computer
 * keyboard, so one key never sounds every tile.
 */
import * as React from 'react';
import { Keys } from 'plantasia.space-design/react/arrow';

import { useEngineDeck, useEngineDims, useEngineTile, useEngineVoiceId } from '../engine/EngineContext';
import { tonalityIntervals } from '../../../sync/tonality';
import { useEngineSubscription } from '../engine/useEngineSubscription';
import { claimKeys, isTypingTarget } from 'entangled-worlds-orbiters-shared/shortcuts';
import { emitSurfaceExpression, emitSurfaceNote } from '../../../input/surfaceNotes';
import { useStageSize } from './stageSize';
import { useKitNames } from './useKeyNames';

/**
 * The keys Keys plays from (the design library's layout: 18 semitones from the first C),
 * plus Z X for the octave and C V for velocity.
 */
/**
 * The letters it plays (`event.key`, lower-case): the piano row, then Z and X for the octave and C and
 * V for velocity. While it is up they are its notes and the shortcuts on them wait (`claimKeys`). The
 * shortcut catalogue lists the same letters (`heldKeys` of Orbiters play) so a settings page can say so.
 */
const KEYS_LAYOUT: readonly string[] = Object.freeze([
  'a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'y', 'h', 'u', 'j', 'k', 'o', 'l', 'p', ';', "'", 'z', 'x', 'c', 'v',
]);

/** Keys' own height on a phone: its key row is 120px, under the octave row. */
const MOBILE_HEIGHT = 158;
/** A natural key's width on a desktop, in px. */
const KEY_WIDTH = 22;
/** The most it shows: C-1 to C7 (C3 = 60), the piano's range. More is keys nobody reaches. */
const MAX_OCTAVES = 8;
/** The octave of middle C (C3 = note 60), which a keyboard narrower than MAX_OCTAVES centres on. */
const MIDDLE_OCTAVE = 3;
/** The lowest a view starts on: C-1, note 12 (the keyboard's MIN_OCTAVE). */
const LOWEST_OCTAVE = -1;

/** The bend and mod wheels beside the keys: two 22px strips and their gaps. */
const WHEELS_WIDTH = 60;

/** Whole octaves (and the closing C) that fit a width beside the wheels, from 1 to MAX_OCTAVES. */
export function octavesFor(width: number): number {
  return Math.min(MAX_OCTAVES, Math.max(1, Math.floor((width - WHEELS_WIDTH - 2 - KEY_WIDTH) / (7 * KEY_WIDTH))));
}

/** The first octave that puts middle C in the middle of `octaves`: C0 for all eight. */
export function centredOctave(octaves: number): number {
  return Math.max(LOWEST_OCTAVE, MIDDLE_OCTAVE - Math.floor(octaves / 2));
}

let nextNoteId = 0;

/**
 * Whether Keys holds the letter keys (true while it is up, until Esc gives them back to the shortcuts).
 * One answer for the app: only the focused Orbiter's Keys plays from the computer keyboard.
 */
let lettersHeld = true;
const lettersListeners = new Set<() => void>();
function setLettersHeld(held: boolean) {
  if (held === lettersHeld) return;
  lettersHeld = held;
  for (const listener of lettersListeners) listener();
}
const subscribeLetters = (listener: () => void) => {
  lettersListeners.add(listener);
  return () => {
    lettersListeners.delete(listener);
  };
};
const readLetters = () => lettersHeld;

/** What Esc closes before it gives the letters back: an open menu, popover or dialog. */
const ESC_OWNERS = '[role="menu"], [role="dialog"], [role="listbox"], [data-radix-popper-content-wrapper]';

/** Whether Keys holds the letter keys, and the switch for its head. */
export function useKeysLetters(): { held: boolean; setHeld: (held: boolean) => void } {
  const held = React.useSyncExternalStore(subscribeLetters, readLetters, readLetters);
  return { held, setHeld: setLettersHeld };
}


/** What an arpeggiator draws on the keys: the notes Hold keeps, and the ones it plays now. */
export interface KeysMarks {
  /** The notes reaching the module from every source (the piano roll, MIDI in, a room), held now. */
  held?: readonly number[];
  latched?: readonly number[];
  playing?: readonly number[];
}

/**
 * `fill`: the keys take the host's whole width (an arpeggiator's, the width of its steps above), with
 * no wheels beside them; the octaves still follow the width. `mobileHeight`: its height on a phone,
 * when other controls share the screen (default 158 px).
 */
export function KeysSurface({ marks, fill = false, mobileHeight = MOBILE_HEIGHT, releasable = false }: { marks?: KeysMarks; fill?: boolean; mobileHeight?: number; releasable?: boolean } = {}) {
  const voiceId = useEngineVoiceId();
  const tile = useEngineTile();
  useEngineSubscription(tile);
  const focused = tile.isPrimary();
  const dims = useEngineDims();
  const dimensionId = React.useSyncExternalStore(dims.subscribe, dims.active) ?? undefined;
  // Before a kit its keys read as its sounds.
  const { keyNames } = useKitNames(dimensionId);
  const narrow = useStageSize().w === 'narrow';
  // The Orbiter's key and scale mark the keys (read only: the header's key menu owns them).
  const deck = useEngineDeck();
  const readScale = React.useCallback(() => {
    const scale = tonalityIntervals(deck.read().tonality);
    return scale ? { root: scale.root, intervals: [...scale.intervals] } : null;
  }, [deck]);
  const [scale, setScale] = React.useState(readScale);
  React.useEffect(() => deck.subscribe((reason) => {
    if (reason === 'tonality') setScale(readScale());
  }), [deck, readScale]);
  // Desktop: as many whole octaves as the panel holds, up to eight, centred on middle C until the
  // player moves them.
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const [octaves, setOctaves] = React.useState(2);
  const [shifted, setShifted] = React.useState<number | null>(null);
  // Measured before the first paint, so the keys never show two octaves and then jump to their width.
  React.useLayoutEffect(() => {
    const el = hostRef.current;
    if (narrow || !el || typeof ResizeObserver === 'undefined') return;
    const measure = () => setOctaves(octavesFor(el.getBoundingClientRect().width + (fill ? WHEELS_WIDTH : 0)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [narrow, fill]);
  // Keys reports one on and one off per pitch; the id pairs them for the router, and the off names
  // the voice its on did, even if the focus moved while the key was held.
  const sounding = React.useRef(new Map<number, { id: string; voiceId: string | null }>());
  const voiceRef = React.useRef(voiceId);
  voiceRef.current = voiceId;

  // The computer keyboard plays on a desktop, and only for the focused Orbiter, until Esc gives the
  // letters back. Keys coming on screen takes them again.
  const { held } = useKeysLetters();
  React.useEffect(() => setLettersHeld(true), []);
  const computerKeys = focused && !narrow && held;
  React.useEffect(() => (computerKeys ? claimKeys(KEYS_LAYOUT) : undefined), [computerKeys]);
  // Only the Keys tab, whose head says who holds the letters, gives them back on Esc.
  React.useEffect(() => {
    if (!computerKeys || !releasable) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || isTypingTarget(event.target)) return;
      // A combobox's Esc is the combobox's (it closes its list).
      if ((event.target as Element | null)?.closest?.('[role="combobox"]')) return;
      // An Esc that closes something (a menu, a dialog, MIDI learn) is that thing's, not Keys'.
      if (document.body.classList.contains('midi-learn-mode') || document.querySelector(ESC_OWNERS)) return;
      setLettersHeld(false);
    };
    // Capture: read what is open before the Esc closes it.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [computerKeys, releasable]);

  const noteOff = React.useCallback((pitch: number) => {
    const note = sounding.current.get(pitch);
    if (!note) return;
    sounding.current.delete(pitch);
    emitSurfaceNote({ type: 'off', id: note.id, pitch, velocity: 0, time: 0, source: 'keyboard', voiceId: note.voiceId });
  }, []);

  const noteOn = React.useCallback((pitch: number, velocity: number) => {
    noteOff(pitch);
    const note = { id: `kb${++nextNoteId}`, voiceId: voiceRef.current };
    sounding.current.set(pitch, note);
    emitSurfaceNote({ type: 'on', ...note, pitch, velocity: velocity / 127, time: 0, source: 'keyboard' });
  }, [noteOff]);

  // Leaving the surface (another panel, another instrument) ends what it was holding.
  React.useEffect(() => () => {
    for (const pitch of [...sounding.current.keys()]) noteOff(pitch);
  }, [noteOff]);

  // Held elsewhere, shown here as if played on these keys: one input whatever its source.
  const heldKeys = marks?.held;
  const incoming = React.useMemo(() => heldKeys?.map((note) => ({ note, velocity: 100, source: 'midi' as const })), [heldKeys]);
  return (
    <div ref={hostRef} className="orbiters-react-ui__keys-surface" onPointerDown={() => setLettersHeld(true)}>
      <Keys
        wheels={!fill}
        onPitchBend={(bend) => emitSurfaceExpression({ bend, voiceId: voiceRef.current })}
        onModulation={(mod) => emitSurfaceExpression({ mod, voiceId: voiceRef.current })}
        scale={scale}
        keyNames={keyNames}
        aria-label="Keys"
        computerKeys={computerKeys}
        range={narrow ? 13 : octaves * 12 + 1}
        keyWidth={narrow || fill ? 'stretch' : KEY_WIDTH}
        octave={narrow ? undefined : shifted ?? centredOctave(octaves)}
        onOctaveChange={narrow ? undefined : setShifted}
        style={narrow ? { height: mobileHeight } : undefined}
        onNoteOn={noteOn}
        onNoteOff={(pitch) => noteOff(pitch)}
        notes={incoming}
        latched={marks?.latched}
        playing={marks?.playing}
      />
    </div>
  );
}
