/**
 * @file KeyboardController.ts
 * @description Centralized keyboard handler that wires transport, dimension, and panel shortcuts.
 * Accounts for iframe focus, prevents repeated key spam, and keeps shortcuts layered for future expansion.
 *
 * In a shared session a deck is somebody's to drive, and this file is one of the two places that
 * has to know it. A pointer never did: a deck this player does not hold wears a full-cell cover, so
 * the mouse physically cannot reach what is under it. A keyboard has no cell to cover — these
 * listeners sit on the document and aim at whatever is focused — so every shortcut here reached
 * straight past the room's gates and moved a deck the player had no claim on. The audible half was
 * caught further down (the engine and the parameter manager refuse the write), which made it worse
 * rather than better: the key did nothing, the interface moved anyway, and the two disagreed.
 *
 * So the gate lives HERE, once, at the entry point — not in each handler. Every shortcut DECLARES
 * what it acts on (`scope`); `handleKeyDown` resolves that to the decks this player may drive and
 * refuses the key when there are none. Handlers are handed their targets and never learn a room
 * exists. A new shortcut is gated by saying what it is, which is the only thing its author knows.
 */

import { chordMatches, matchShortcut, parseChord } from 'entangled-worlds-orbiters-shared/shortcuts';
import { PANEL_IDS, PANEL_RAIL_ORDER, type PanelId } from '../core/PanelManager';
import { toggleMidiLearnMode } from './midi/midiLearnToggle';
import { voiceRegistry } from '../voice/VoiceRegistry';
import { setCameraFocus } from '../world/cameraFocus';
import { offersBody } from '../voice/voiceRack';
import { isPerformanceModeEnabled } from '../config/performanceMode';
import { BODY_SELECT_EVENT, DIMENSION_SELECT_EVENT } from './bodySelect';
import { roomStore } from '../room/roomStore';
import { playPressStops } from '../room/playPressStops';
import { getWorldInteractionModeFromUrl } from '../utils/urlParams';
import { slotOfDigit } from './playSnapshot';
import { isStoredOrbiterId } from '../api/playSnapshotService';
import { playVoiceArgs, runPlay, runPlayAsync } from '../ui/react/engine/playCapabilities';
import { bindShortcutOverrides, orbitersBindings, scopeOfShortcut } from './shortcutSettings';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the orbiter, mode controller, panel manager and voice contexts are untyped collaborators
type Loose = any;
type Body = 'world' | 'moon' | 'star';
/**
 * What an action does when its key is pressed, or when it is picked from the command menu (no event
 * then): handed the decks it may act on (null for a `client` action).
 */
export type ShortcutHandler = (event: KeyboardEvent | null, targetIds: string[] | null) => void;
export interface ShortcutHandlerOptions {
    /** A press sooner than this after the last one is dropped. */
    throttleMs?: number;
    /** Held, it acts again on every repeat (undo held down). Otherwise a held key acts once. */
    repeats?: boolean;
    /** Whether the action is there at all right now; when not, its keys are free for the next one. */
    enabled?: () => boolean;
}
interface KeyboardDeps { orbiter?: Loose; worldModeController?: Loose; panelManager?: Loose }

/**
 * Every key Orbiters answers comes from the shortcut catalogue (the backend's, read in
 * shortcutSettings): the Studio's first, so where the Studio and play name the same key (⌘Z, Shift+M)
 * the Studio's action is the one. The matcher says which action a press is; what it does is
 * registered here (`onShortcut`), by id, whether or not the catalogue has been read yet. What an
 * action acts on (its scope) is the catalogue's, read when it runs: an action the catalogue does not
 * list has no key and runs from nowhere.
 */

/** The catalogue's name of each panel on the rail (its action is `orbiters.play.panel.<name>`). */
const PANEL_ACTION_NAMES: Partial<Record<PanelId, string>> = {
    [PANEL_IDS.JAMMING]: 'jamming',
    [PANEL_IDS.PLAYBACK]: 'playback',
    [PANEL_IDS.COSMIC_LFO]: 'cosmicLfo',
    [PANEL_IDS.SENSORS]: 'sensors',
};

/** The bodies, in the order they are named: the World, its Moon, the Star. */
const BODIES: readonly Body[] = ['world', 'moon', 'star'];

/** The snapshot slots by the digit each shows, as the catalogue names them (1 … 9, then 0). */
const SNAPSHOT_DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0];

interface RegisteredAction {
    handler: ShortcutHandler;
    throttleMs: number;
    repeats: boolean;
    enabled: (() => boolean) | null;
    lastInvokedAt: number;
}

/**
 * What each action does, by action id: the controller's own, and those a surface adds while it is up.
 * The latest enabled registration of an action is the one; releasing it hands the action back to the
 * one before (two Mappings drawers can be mounted at once).
 */
const actions = new Map<string, RegisteredAction[]>();

function handlerOf(actionId: string): RegisteredAction | undefined {
    const stack = actions.get(actionId);
    if (!stack) return undefined;
    for (let i = stack.length - 1; i >= 0; i -= 1) {
        const entry = stack[i];
        if (!entry.enabled || entry.enabled()) return entry;
    }
    return undefined;
}

/**
 * Do an action as its key would (the command menu): the same handler, behind the same room gate. A
 * `voice` action no deck of this player's is focused for does nothing.
 */
export function runShortcut(actionId: string): boolean {
    const entry = handlerOf(actionId);
    const scope = scopeOfShortcut(actionId);
    if (!entry || !scope) return false;
    let targetIds: string[] | null = null;
    if (scope === SCOPE.VOICE) {
        targetIds = getDrivableFocusTargets();
        if (targetIds === null) return false;
    }
    entry.handler(null, targetIds);
    entry.lastInvokedAt = performance.now();
    return true;
}

/** Whether an action of the catalogue does anything right now. */
export function isShortcutHandled(actionId: string): boolean {
    return handlerOf(actionId) !== undefined;
}

/**
 * Give an action of the catalogue its handler, until the returned release is called. A surface (the
 * Studio) registers its own actions while it is mounted; the keys stay the catalogue's. The keyboard
 * controller starts listening if it was not yet (a Studio can open before any Orbiter plays).
 */
export function onShortcut(actionId: string, handler: ShortcutHandler, options: ShortcutHandlerOptions = {}): () => void {
    const release = register(actionId, handler, options);
    KeyboardController.initialize();
    return release;
}

function register(actionId: string, handler: ShortcutHandler, options: ShortcutHandlerOptions = {}): () => void {
    const entry: RegisteredAction = {
        handler,
        throttleMs: Math.max(options.throttleMs ?? 0, 0),
        repeats: options.repeats === true,
        enabled: options.enabled ?? null,
        // Never pressed: the first press always lands, however soon after the page opened.
        lastInvokedAt: -Infinity,
    };
    actions.set(actionId, [...(actions.get(actionId) ?? []), entry]);
    return () => {
        const rest = (actions.get(actionId) ?? []).filter((registered) => registered !== entry);
        if (rest.length) actions.set(actionId, rest);
        else actions.delete(actionId);
    };
}

/**
 * The keys of the actions that could be this press and have a handler right now, in catalogue order.
 * Only actions with a key this press could be are asked whether they are enabled.
 */
function* liveBindings(event: KeyboardEvent): Generator<readonly [string, readonly string[]]> {
    // Each action's keys: the catalogue's defaults with this person's overrides on top.
    for (const [actionId, keys] of orbitersBindings()) {
        const could = keys.some((key) => {
            const chord = parseChord(key);
            return chord !== null && chordMatches(chord, event.code, event);
        });
        if (could && handlerOf(actionId)) yield [actionId, keys];
    }
}


/**
 * What a shortcut acts ON — and therefore what has to be true before it may act at all.
 *
 * `VOICE` — it drives the focused deck(s). Gated: the targets are filtered down to the decks this
 * player holds, and the key is refused outright when none are left.
 *
 * `CLIENT` — it is about this machine and no deck. Learn mode is a property of the MIDI hardware in
 * front of this person; a room has no opinion on it, and gating it would strand a spectator who
 * simply wants their own controller mapped before their turn.
 */
const SCOPE = Object.freeze({ VOICE: 'voice', CLIENT: 'client' } as const);

function normalizeDimensionId(definition: Loose) {
    if (!definition) return null;
    return (
        definition.id ||
        definition.dimensionId ||
        definition.dimension?.id ||
        definition?.label ||
        null
    );
}

/**
 * The decks a voice-scoped shortcut may act on — or `null` when it may act on none and the key has
 * to be refused.
 *
 * Multi-selection returns every selected voice; single-focus returns just the active one. So a
 * shortcut gangs across a shift-selection and acts on the one focused voice otherwise.
 *
 * Outside a room that list is the answer, including when it is EMPTY: nothing focused is the
 * single-orbiter boot the handlers' own fallbacks exist for, and that path is untouched. Inside a
 * room the empty list is not a fallback but a refusal — every act in a room names a deck, and a
 * deck nobody focused is not one this player may be assumed to hold.
 */
function getDrivableFocusTargets() {
    const focused = voiceRegistry.getFocusTargets();
    if (!roomStore.isActive) return focused;
    const drivable = focused.filter((voiceId) => roomStore.canSelfDrive(voiceId));
    return drivable.length > 0 ? drivable : null;
}

/**
 * May a shortcut fall back to the cached `orbiter` / `worldModeController` / `panelManager` deps?
 * Never in a room.
 *
 * Those predate the registry and are last-writer-wins across tiles — every tile's boot calls
 * `updateDependencies`, so they point at whichever booted last rather than the one under the user's
 * hand. Alone that is merely imprecise, and the legacy single-orbiter boot has nothing else to use.
 * In a room it is a way straight back around the gate: registration is two-phase and some voices
 * register with no manager at all, so a key aimed at ONE deck whose own manager has not landed yet
 * would fall through and drive a DIFFERENT tile's — one the room never got to have an opinion on.
 * Doing nothing is the honest answer; the deck's own manager registers a moment later.
 */
function mayUseCachedDeps() {
    return !roomStore.isActive;
}

export class KeyboardController {
    static #instance: KeyboardController | null = null;
    declare _boundHandleVisibility: () => void;
    declare _boundHandleFocus: () => void;
    declare _boundHandleBlur: () => void;
    declare _boundMarkFocused: () => void;
    declare _boundKeyUp: (event: KeyboardEvent) => void;
    declare _boundKeyDown: (event: KeyboardEvent) => void;
    declare lastFocusEventTs: number;
    declare isFocused: boolean;
    declare _recHeld: { ids: string[]; code: string } | null;
    declare _restartInFlight: boolean;
    declare activeKeys: Set<string>;
    declare panelManager: Loose;
    declare worldModeController: Loose;
    declare orbiter: Loose;

    /**
     * Initializes (or updates) the singleton instance.
     * @param deps.orbiter - Current orbiter instance for transport actions.
     * @param deps.worldModeController - Controller that exposes dimension helpers.
     * @param deps.panelManager - Panel manager singleton for panel switching.
     */
    static initialize(deps: KeyboardDeps = {}): KeyboardController {
        if (KeyboardController.#instance) {
            KeyboardController.#instance.updateDependencies(deps);
            return KeyboardController.#instance;
        }
        KeyboardController.#instance = new KeyboardController(deps);
        return KeyboardController.#instance;
    }

    constructor({ orbiter = null, worldModeController = null, panelManager = null }: KeyboardDeps = {}) {
        if (KeyboardController.#instance) {
            throw new Error('KeyboardController is a singleton. Use KeyboardController.initialize().');
        }
        this.orbiter = orbiter;
        this.worldModeController = worldModeController;
        this.panelManager = panelManager;

        this.activeKeys = new Set();
        // Guards Shift+Space against overlapping itself — see `playFromBeginning`.
        this._restartInFlight = false;
        // The voices a held R is recording, and the key it is (its key-up ends the take).
        this._recHeld = null;
        this.isFocused = typeof document === 'undefined' ? false : document.hasFocus();
        this.lastFocusEventTs = 0;

        this._boundKeyDown = this.handleKeyDown.bind(this);
        this._boundKeyUp = this.handleKeyUp.bind(this);
        this._boundMarkFocused = this.markFocused.bind(this);
        this._boundHandleBlur = this.handleBlur.bind(this);
        this._boundHandleFocus = this.handleFocus.bind(this);
        this._boundHandleVisibility = this.handleVisibilityChange.bind(this);

        this.attachListeners();
        this.registerDefaultLayers();
        // The person's own keys: read now, and again whenever this page comes back to the front.
        bindShortcutOverrides();
    }

    /**
     * Forget a voice that is going away: the cached deps that are still its own are dropped, so the
     * singleton (page-long) does not keep a removed tile alive, nor aim a shortcut at it.
     */
    static release({ orbiter = null, worldModeController = null, panelManager = null }: KeyboardDeps = {}) {
        const instance = KeyboardController.#instance;
        if (!instance) return;
        if (orbiter && instance.orbiter === orbiter) instance.orbiter = null;
        if (worldModeController && instance.worldModeController === worldModeController) instance.worldModeController = null;
        if (panelManager && instance.panelManager === panelManager) instance.panelManager = null;
    }

    updateDependencies({ orbiter = null, worldModeController = null, panelManager = null }: KeyboardDeps = {}) {
        if (orbiter) this.orbiter = orbiter;
        if (worldModeController) this.worldModeController = worldModeController;
        if (panelManager) this.panelManager = panelManager;
    }

    attachListeners() {
        if (typeof document === 'undefined' || typeof window === 'undefined') {
            return;
        }
        document.addEventListener('keydown', this._boundKeyDown, true);
        document.addEventListener('keyup', this._boundKeyUp, true);
        document.addEventListener('pointerdown', this._boundMarkFocused, true);
        document.addEventListener('pointerup', this._boundMarkFocused, true);
        document.addEventListener('mousedown', this._boundMarkFocused, true);
        document.addEventListener('touchstart', this._boundMarkFocused, { passive: true, capture: true });
        window.addEventListener('blur', this._boundHandleBlur, true);
        window.addEventListener('focus', this._boundHandleFocus, true);
        document.addEventListener('visibilitychange', this._boundHandleVisibility, true);
    }

    detachListeners() {
        if (typeof document === 'undefined' || typeof window === 'undefined') {
            return;
        }
        document.removeEventListener('keydown', this._boundKeyDown, true);
        document.removeEventListener('keyup', this._boundKeyUp, true);
        document.removeEventListener('pointerdown', this._boundMarkFocused, true);
        document.removeEventListener('pointerup', this._boundMarkFocused, true);
        document.removeEventListener('mousedown', this._boundMarkFocused, true);
        document.removeEventListener('touchstart', this._boundMarkFocused, true);
        window.removeEventListener('blur', this._boundHandleBlur, true);
        window.removeEventListener('focus', this._boundHandleFocus, true);
        document.removeEventListener('visibilitychange', this._boundHandleVisibility, true);
    }

    registerDefaultLayers() {
        // Transport: Space toggles, Shift+Space restarts from zero — always a restart, never a pause.
        // Shift+Space used to fall through to a toggle whenever the ACTIVE voice happened to be
        // playing, which made the key mean two different things depending on a state the user cannot
        // see across a selection. No `this.orbiter` guard on the toggle: that cached dependency is
        // last-writer-wins across tiles and is null in the collection shell until some tile boots,
        // while `togglePlayback` already resolves per-voice transports from the registry.
        register('orbiters.play.transport.toggle', (_event, targetIds) => this.togglePlayback(targetIds));
        register('orbiters.play.transport.restart', (_event, targetIds) => { void this.playFromBeginning(targetIds); });

        // 1, 2, 3 pick a dimension; Option (Alt) + a digit recalls that snapshot slot, Option + Shift
        // + a digit stores into it. By the key's place (`code`), so the characters Option types on a
        // Mac (¡ ™ £) change nothing.
        [1, 2, 3].forEach((n) => {
            register(`orbiters.play.dimension.${n}`, (_event, targetIds) => this.setActiveDimensionByIndex(n - 1, targetIds));
        });
        SNAPSHOT_DIGITS.forEach((digit) => {
            const slot = slotOfDigit(digit);
            register(`orbiters.play.snapshot.recall.${digit}`, (_event, targetIds) => this.useSnapshotSlot(slot, false, targetIds));
            register(`orbiters.play.snapshot.store.${digit}`, (_event, targetIds) => this.useSnapshotSlot(slot, true, targetIds));
        });

        // Panels (A, S, D, F). Voice-scoped even though a panel makes no sound: which panel a deck
        // is showing is mirrored to the whole room, so a non-holder switching their own copy is not
        // a private view — it is this client quietly disagreeing with everyone else about a deck,
        // until the next remote change snaps it back.
        PANEL_RAIL_ORDER.forEach((panelId) => {
            const name = PANEL_ACTION_NAMES[panelId];
            if (name) register(`orbiters.play.panel.${name}`, (_event, targetIds) => this.activatePanel(panelId, targetIds), { throttleMs: 150 });
        });

        // R: the transport's REC. Held, it records a take while it is held; Shift+R turns REC on and
        // off. With nothing armed, REC arms the module shown.
        register('orbiters.play.rec.hold', (event, targetIds) => {
            const ids = this.recTargets(targetIds);
            // Already on (Shift+R), R leaves it.
            if (!ids.length || this.recArmed(ids)) return;
            this.setRec(ids, true);
            if (event) this._recHeld = { ids, code: event.code };
        });
        register('orbiters.play.rec.toggle', (_event, targetIds) => {
            const ids = this.recTargets(targetIds);
            if (ids.length) this.setRec(ids, 'toggle');
        });

        // ⌘/Ctrl+Z takes back the voice's last edit while playing, ⌘/Ctrl+Shift+Z (or Ctrl+Y) makes it
        // again (`history.undo` / `history.redo`); held, it steps again (a key with ⌘ down hears no
        // key-up on macOS). In the Studio these keys are the Studio's own undo and redo, never these.
        const playing = () => getWorldInteractionModeFromUrl() !== 'edit';
        register('orbiters.play.history.undo', (_event, targetIds) => this.stepHistory('history.undo', targetIds), { repeats: true, enabled: playing });
        register('orbiters.play.history.redo', (_event, targetIds) => this.stepHistory('history.redo', targetIds), { repeats: true, enabled: playing });

        register('orbiters.play.midiLearn', () => this.toggleMidiLearnMode(), { throttleMs: 300 });

        // P: performance mode on and off (the 3D stops so the audio has the device), as the more
        // menu's toggle does: a preference of this machine, every Orbiter in the window at once.
        register('orbiters.play.performanceMode', () => runPlay('view.setPerformanceMode', { on: !isPerformanceModeEnabled() }), { throttleMs: 300 });

        // Q, W, E — the World, the Moon, the Star. Each also sends the camera there (the Star: its
        // system's barycenter), the same choice the button in the bottom-left corner makes (the one
        // store the scene reads every frame, mirrored to the room: the deck's camera, not the viewer's).
        BODIES.forEach((body) => {
            register(`orbiters.play.body.${body}`, (_event, targetIds) => this.selectBody(body, targetIds), { throttleMs: 150 });
        });
    }

    /**
     * Pick a body for the focused voices: their cameras go there, and the Studio, if open, picks the
     * body it edits (BODY_SELECT_EVENT).
     * Every voice of a shift-selection gets the same body, so they always agree.
     */
    selectBody(body: string, targetIds = getDrivableFocusTargets()) {
        if (targetIds === null || !BODIES.includes(body as Body)) return;
        const activeId = voiceRegistry.getActive()?.id ?? null;
        // A voice whose Orbiter has no such body keeps its camera.
        const ids = (targetIds.length ? targetIds : ([activeId].filter(Boolean) as string[]))
            .filter((id) => offersBody(voiceRegistry.get(id)?.rack?.modules?.bodyDimensions?.(), body as Body));
        if (!ids.length) return;
        ids.forEach((id) => setCameraFocus(id, body as Body));
        if (typeof document !== 'undefined') {
            document.dispatchEvent(new CustomEvent(BODY_SELECT_EVENT, { detail: { body, voiceIds: ids } }));
        }
    }

    /** Whether this window is the one being played: focused, and the press not taken by someone else. */
    shouldHandleEvent(event: KeyboardEvent) {
        return Boolean(event && !event.defaultPrevented && this.isFocused);
    }

    handleKeyDown(event: KeyboardEvent) {
        if (!this.shouldHandleEvent(event)) return;
        // The catalogue's answer, with the modifiers, a field being typed in and the on-screen
        // keyboard's letters already decided by the shared matcher.
        const actionId = matchShortcut(event, liveBindings(event));
        const entry = actionId ? handlerOf(actionId) : undefined;
        if (!actionId || !entry) return;
        const { code } = event;
        if (event.repeat && !entry.repeats && this.activeKeys.has(code)) {
            return;
        }
        const now = performance.now();
        if (entry.throttleMs && now - entry.lastInvokedAt < entry.throttleMs) {
            return;
        }

        if (!entry.repeats) this.activeKeys.add(code);

        // The room's answer for this key, resolved ONCE here rather than by each handler.
        //
        // A refused key is SWALLOWED, not ignored: it is still this app's key, and handing it back
        // to the browser would let Space scroll the studio out from under a player who is merely
        // watching a deck they don't hold. It is also silent — the pointer cover says no by simply
        // not responding, and a room of four people leaning on keys is the last place to start
        // stacking up notifications.
        let targetIds = null;
        if (scopeOfShortcut(actionId) === SCOPE.VOICE) {
            targetIds = getDrivableFocusTargets();
            if (targetIds === null) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
        }

        entry.handler(event, targetIds);
        entry.lastInvokedAt = now;
        event.preventDefault();
        event.stopPropagation();
    }

    handleKeyUp(event: KeyboardEvent) {
        const { code } = event;
        if (!code) return;
        this.activeKeys.delete(code);
        // R let go: the take it held ends.
        if (this._recHeld && code === this._recHeld.code) {
            this.setRec(this._recHeld.ids, false);
            this._recHeld = null;
        }
    }

    /**
     * Turn REC on, off or flip it on these voices, through the play action (`rec.set`) as any caller
     * does; a flip goes by the first voice's state, so a selection agrees.
     */
    setRec(ids: string[], on: boolean | 'toggle') {
        const args = ids.map((id: string) => playVoiceArgs(id));
        const next = on === 'toggle' ? !this.recArmed(ids) : on;
        args.forEach((voice: Loose) => runPlay('rec.set', { ...voice, on: next }));
    }

    /** Is REC on (by the first voice's state, so a selection agrees)? */
    recArmed(ids: string[]) {
        return (runPlay('rec.state', playVoiceArgs(ids[0])) as { on?: boolean } | undefined)?.on === true;
    }

    /**
     * Undo or redo on one voice: each has its own history, and an edit is of one voice, so a selection
     * steps the active voice when it is in it, else its first.
     */
    stepHistory(action: Loose, targetIds: string[] | null) {
        const ids = this.recTargets(targetIds);
        if (!ids.length) return;
        const activeId = voiceRegistry.getActive()?.id ?? null;
        runPlay(action, playVoiceArgs(ids.includes(activeId!) ? activeId : ids[0]));
    }

    /** The voices a Rec key acts on: the focused selection, else the active voice. */
    recTargets(targetIds: string[] | null): string[] {
        if (targetIds === null) return [];
        const activeId = voiceRegistry.getActive()?.id ?? null;
        return targetIds.length ? targetIds : ([activeId].filter(Boolean) as string[]);
    }

    markFocused() {
        this.isFocused = true;
        this.lastFocusEventTs = performance.now();
    }

    handleBlur(event?: Event) {
        // The window's own blur, not a field's: this listener captures, so every element's blur
        // passes through it too, and a field losing focus (Enter, Escape) is still this window.
        if ((event?.target as Node | null | undefined)?.nodeType !== undefined) return;
        this.isFocused = false;
        // A held as the window loses focus never hears its key-up: the take ends here.
        if (this._recHeld) {
            this.setRec(this._recHeld.ids, false);
            this._recHeld = null;
        }
    }

    handleFocus() {
        this.isFocused = true;
    }

    handleVisibilityChange() {
        if (typeof document === 'undefined') return;
        this.isFocused = document.visibilityState === 'visible' && document.hasFocus();
    }

    togglePlayback(targetIds = getDrivableFocusTargets()) {
        if (targetIds === null) return;
        let handled = false;
        for (const id of targetIds) {
            const transport = voiceRegistry.get(id)?.transportControl ?? null;
            if (transport?.toggle) {
                handled = true; // a per-voice transport owns this key — never fall through to the orbiter
                // Room mode: match the transport button. A start routes (quantized) through the room,
                // but a pause is unrouted and would stop only this client — a silent divergence. So
                // while this voice is playing in a room, Space performs the routed, beat-quantized
                // stop (the same synced stop the Stop control publishes) instead of a local pause.
                if (playPressStops(transport.getState?.())) {
                    transport.stop?.();
                    continue;
                }
                transport.toggle();
            }
        }
        if (handled) {
            return;
        }

        // Fallback to direct orbiter control (no per-voice transport available) — legacy boots only.
        const orbiter = mayUseCachedDeps() ? this.orbiter : null;
        if (!orbiter) return;
        const isPlaying = this.isPlaybackRunning();
        if (isPlaying) {
            // In a room a pause is unrouted (local-only). Route the beat-quantized stop instead so
            // both sides stay synced — the same rule as the transport path above.
            if (roomStore.isActive) {
                if (typeof orbiter.stop === 'function') orbiter.stop();
                return;
            }
            if (typeof orbiter.pause === 'function') {
                orbiter.pause();
            } else if (typeof orbiter.stop === 'function') {
                orbiter.stop();
            }
            return;
        }
        if (typeof orbiter.play === 'function') {
            orbiter.play();
        }
    }

    /**
     * Shift+Space — every selected voice restarts from the top, together.
     *
     * This shortcut predates multi-focus and was the last one still reading the single-orbiter
     * world: the cached `this.orbiter` (last-writer-wins across tiles — every tile's boot calls
     * `updateDependencies`, so it points at whichever booted last, not the focused one) plus the
     * ACTIVE voice's engine. With two orbiters selected that restarted exactly one of them, and not
     * reliably the one under the user's hand. It now resolves its targets the way every other
     * shortcut here does — live, from the registry, across the whole selection.
     *
     * Being synchronized is the three phases below, and it is why this cannot just loop
     * "seek, then play" voice by voice: a seek is async (a rewind asked of a PLAYING deck is
     * quantized onto that deck's own bar grid; a room seek waits for a shared bar), so a per-voice
     * loop starts the second orbiter only once the first one's rewind has landed — audibly
     * staggered. Instead the whole selection is brought to the same state, rewound together, and
     * only then started in one pass with nothing awaited in between.
     */
    async playFromBeginning(targetIds = getDrivableFocusTargets()) {
        if (targetIds === null) return;
        const voices = this._resolveTransportVoices(targetIds);
        if (!voices.length) return;

        // Re-entrancy: a second press while a restart is mid-flight is dropped, not queued. Both
        // presses mean the same thing — "be at zero, playing" — so the one already running is the
        // answer. Left unguarded the second press reads the state the first one has already begun
        // writing (the transport flips to 'playing' synchronously, long before the engine's unlock
        // and load finish) and rewinds a deck it believes is running, landing the playhead at zero a
        // bar late.
        if (this._restartInFlight) return;
        this._restartInFlight = true;
        try {
            // Phase 1 — the voices still running are PAUSED, which is what makes their rewind land
            // now instead of on their own next bar; that bar is what would otherwise split a
            // selection mixing a playing orbiter with an idle one. Paused, not stopped, on purpose:
            // `TransportControl.stop` also tears down the realm-wide screen capture (see the warning
            // in `export/captureWindow.ts`), so a stop here would end the recording of the very
            // performance the user is restarting. Driven through the ENGINE rather than the
            // transport because `TransportControl` dedupes against its own in-flight action and
            // would hand back an unrelated promise having paused nothing.
            //
            // Skipped entirely in a room, where this phase is not merely unnecessary but harmful: a
            // pause is unrouted (local-only), and a stop is worse still — `AudioEngineAdapter.stop`
            // publishes the stop to every peer but only ARMS its own, so the await returns with this
            // deck still playing and the start behind it cancels the armed stop and returns early
            // without ever publishing a start. The peers stop; this client plays on.
            if (!roomStore.isActive) {
                await this._settleAll(
                    voices
                        .filter(({ transport, engine }) => (
                            transport?.getState?.() === 'playing' || engine?.isPlaying?.() === true
                        ))
                        .map(({ engine }) => engine?.pause?.()),
                    'pause',
                );
            }

            // Phase 2 — rewind to the beginning of the audio, and wait for all of it. Explicit
            // rather than leaning on the rewind a stop performs: a start position the user placed
            // earlier is where a plain play would resume, and Shift+Space means zero.
            //
            // In a room this await does NOT mean "rewound" — a room seek anchors itself to a shared
            // beat and returns at once rather than blocking for a bar. That is fine, because there
            // the anchor is the synchronization: the rewind is PUBLISHED, so every client applies it
            // on the same beat, which is a stronger guarantee than anything arranged locally here.
            await this._settleAll(voices.map(({ engine }) => this._seekTransportToStart(engine)), 'rewind');

            // Phase 3 — start them in ONE synchronous pass. Outside a room no `await` may separate
            // these calls; that is the whole of the local synchronization.
            for (const { engine } of voices) {
                // Through the ENGINE, for the same reason phase 1 is: `TransportControl.play` opens
                // with `if (this._actionInFlight) return this._actionInFlight`, so a restart landing
                // while that tile's own Play is still awaiting its unlock/load would be handed the
                // older promise and start nothing — leaving that one voice paused at zero while its
                // siblings run, silently, since the promise it returns resolves fine. The play/pause
                // button still follows: `TransportControl.init` mirrors the engine's playback-state
                // events, which is what already carries the pause in phase 1.
                void Promise.resolve(engine?.play?.()).catch((error) => {
                    console.warn('[KeyboardController] Failed to restart a voice', error);
                });
            }
        } finally {
            this._restartInFlight = false;
        }
    }

    /**
     * The voices a transport shortcut acts on: every SELECTED voice, resolved live from the registry
     * rather than from the cached `this.orbiter`. Falls back to that cached orbiter only when the
     * registry knows nothing — a legacy single-orbiter boot whose engine never registered.
     */
    _resolveTransportVoices(targetIds = getDrivableFocusTargets()): Array<{ engine: Loose; transport: Loose; }> {
        if (targetIds === null) return [];
        // The fallback hangs off "nothing is focused", NOT "the focused voices turned up no engine".
        // Keyed off the latter, a selection whose engines have not finished booting would fall
        // through to the cached orbiter and restart whichever tile booted last — a voice the user
        // never selected. With nothing focused there is no selection to contradict, so the cached
        // orbiter is the only thing it can mean.
        if (!targetIds.length) {
            return mayUseCachedDeps() && this.orbiter ? [{ engine: this.orbiter, transport: null }] : [];
        }
        return targetIds
            .map((id) => voiceRegistry.get(id))
            .filter(Boolean)
            .map((voice: Loose) => ({
                engine: voice.audioEngine ?? null,
                transport: voice.transportControl ?? null,
            }))
            // An ENGINE is the requirement, not merely a transport: the engine is what owns the
            // rewind. Registration is two-phase (identity first, the engine once its async init
            // lands), so a voice can hold a transport and no engine for a moment — starting that one
            // would resume it from wherever it was left, silently, while its siblings begin at zero.
            // Skipping it is the honest answer; the next press catches it.
            .filter(({ engine }) => Boolean(engine));
    }

    /**
     * Wait for one restart phase to land across every voice. Settled, not `Promise.all`'s
     * fail-fast: one deck failing to rewind must not abandon the others mid-restart, which would
     * leave the selection split between the old position and zero.
     * @param results one entry per voice (non-promises pass straight through).
     * @param label what the phase was, for the warning.
     */
    _settleAll(results: unknown[], label: string) {
        return Promise.all(results.map((result) => Promise.resolve(result).catch((error) => {
            console.warn(`[KeyboardController] Failed to ${label} before restart`, error);
        })));
    }

    _seekTransportToStart(target: Loose) {
        if (!target) {
            return null;
        }
        try {
            if (typeof target.seekToMilliseconds === 'function') {
                return target.seekToMilliseconds(0);
            }
            if (typeof target.seek === 'function') {
                return target.seek(0);
            }
        } catch (error) {
            console.warn('[KeyboardController] Failed to seek to start', error);
        }
        return null;
    }

    isPlaybackRunning() {
        try {
            const engine = voiceRegistry.getActive()?.audioEngine ?? null;
            if (engine?.isPlaying) {
                return Boolean(engine.isPlaying());
            }
        } catch (_) {}

        return false;
    }

    /**
     * Recall a snapshot slot on the focused voices, or store where each stands into it: every voice of
     * a shift-selection uses its own slot of that number.
     */
    useSnapshotSlot(slot: number, store: Loose, targetIds = getDrivableFocusTargets()) {
        if (targetIds === null) return;
        // No voice named (single-orbiter): the registry's one voice.
        let voices: { id: string | null; args: { voice?: string } }[] = targetIds.length ? targetIds.map((id) => ({ id, args: playVoiceArgs(id) })) : [{ id: null, args: {} }];
        if (store && voices.length > 1) {
            // Voices playing one Orbiter share its slots: one store each, from the focused voice first,
            // or each would write over the one before.
            const activeId = voiceRegistry.getActive()?.id ?? null;
            // Only an Orbiter the platform holds has slots shared between voices; a draft's are each voice's own.
            const orbiterOf = ({ id }: { id: string | null }) => {
                const orbiterId = voiceRegistry.get(id!)?.dataManager?.activeConfigRequest?.orbiterId;
                return isStoredOrbiterId(orbiterId) ? orbiterId : null;
            };
            const seen = new Set();
            voices = [...voices].sort((a, b) => ((b.id === activeId) as unknown as number) - ((a.id === activeId) as unknown as number)).filter((entry) => {
                const orbiterId = orbiterOf(entry);
                if (!orbiterId) return true;
                if (seen.has(orbiterId)) return false;
                seen.add(orbiterId);
                return true;
            });
        }
        voices.forEach(({ args }) => {
            if (store) {
                runPlay('snapshot.save', { ...args, slot });
                return;
            }
            // At once when the slot holds one; when it is empty, the slots may not have been read yet:
            // read them, then try once more.
            if (runPlay('snapshot.recall', { ...args, slot }) !== undefined) return;
            void runPlayAsync('snapshot.loadSlots', args)
                .then(() => runPlay('snapshot.recall', { ...args, slot }))
                .catch(() => {});
        });
    }

    setActiveDimensionByIndex(index: number, targetIds = getDrivableFocusTargets()) {
        if (typeof index !== 'number' || targetIds === null) return;
        // A stage showing the Moon or the Star takes the key for that body's dimension: for its own
        // voice, whose World then keeps its dimension, or for every voice (null, a single Orbiter).
        if (typeof document !== 'undefined') {
            const ids = targetIds.length ? targetIds : [voiceRegistry.getActive()?.id].filter(Boolean);
            const taken: (string | null)[] = [];
            document.dispatchEvent(new CustomEvent(DIMENSION_SELECT_EVENT, { detail: { index, voiceIds: ids, taken } }));
            if (taken.includes(null)) return;
            if (taken.length) {
                if (!targetIds.length) return;
                targetIds = targetIds.filter((id) => !taken.includes(id));
                if (!targetIds.length) return;
            }
        }
        if (targetIds.length) {
            for (const id of targetIds) {
                const voice = voiceRegistry.get(id);
                const fallbackMode = targetIds.length === 1 && mayUseCachedDeps() ? this.worldModeController : null;
                this._applyDimensionToVoice(voice?.worldMode ?? fallbackMode, voice?.id ?? null, index);
            }
        } else if (mayUseCachedDeps()) {
            const active = voiceRegistry.getActive();
            this._applyDimensionToVoice(active?.worldMode ?? this.worldModeController, active?.id ?? null, index);
        }
    }

    // Switch ONE voice's mode controller to its index-th dimension and broadcast a voice-stamped
    // dimension-changed event (so only that tile's React surfaces re-read). Extracted so the shortcut can
    // drive either the single focused voice or every selected voice through one code path.
    _applyDimensionToVoice(mode: Loose, voiceId: string | null, index: number) {
        // Resolved live from the registry — NOT the cached `this.worldModeController`, which is
        // last-writer-wins across tiles (every tile's boot calls updateDependencies, so it pointed at
        // whichever tile booted last, not the focused one).
        if (!mode) {
            return;
        }
        const list = mode.getAvailableDimensions?.();
        if (!Array.isArray(list) || !list.length) {
            return;
        }
        const target = list[index];
        const dimensionId = normalizeDimensionId(target);
        if (!dimensionId) {
            return;
        }

        const didChange = mode.setActiveDimension?.(dimensionId, {
            source: 'keyboard',
            broadcast: true,
        });
        if (didChange && typeof document !== 'undefined') {
            document.dispatchEvent(
                new CustomEvent('orbiters:dimension-changed', {
                    detail: {
                        dimensionId,
                        label: target?.label ?? target?.dimensionLabel ?? dimensionId,
                        source: 'keyboard',
                        // Stamp the voice this switch acts on — only that tile's React
                        // surfaces re-read (single-orbiter null → byte-identical).
                        voiceId,
                    },
                }),
            );
        }
    }

    activatePanel(panelId: string, targetIds = getDrivableFocusTargets()) {
        if (!panelId || targetIds === null) {
            return;
        }
        if (targetIds.length === 0) {
            const panelManager = mayUseCachedDeps() ? this.panelManager : null;
            if (panelManager?.activatePanel && panelManager.getActivePanel?.() !== panelId) {
                panelManager.activatePanel(panelId);
            }
            return;
        }
        for (const id of targetIds) {
            const fallbackManager = targetIds.length === 1 && mayUseCachedDeps() ? this.panelManager : null;
            const panelManager = voiceRegistry.get(id)?.panelManager ?? fallbackManager;
            if (!panelManager?.activatePanel) continue;
            if (panelManager.getActivePanel?.() === panelId) continue;
            panelManager.activatePanel(panelId);
        }
    }

    toggleMidiLearnMode() {
        // Direct import — learn mode is voice-independent, so this works with ZERO voices
        // loaded (the collection studio shell initializes this singleton at boot exactly for
        // that). The old window-global indirection + panel fallback are gone with it.
        void toggleMidiLearnMode();
    }
}

export default KeyboardController;
