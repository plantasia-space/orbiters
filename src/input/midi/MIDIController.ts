/**
 * @file src/input/midi/MIDIController.ts
 * @description The MIDI controller the app talks to: one page-long instance that wires the MIDI engine
 * (`engine/`) together and answers the calls the app and the React hooks make.
 *
 * What does the work:
 * - `engine/decoder.ts` reads the wire into control events, at each control's own resolution;
 * - `engine/dispatch.ts` takes an event to everything bound to it (room first, then autofocus, then
 *   the kick, toggle, select, relay or value);
 * - `engine/store.ts` holds every live binding once, projected from the saved slices
 *   (`ScopedMidiMap.ts`) by `engine/runtime.ts`, which keeps controls, slices and store in step;
 * - `engine/scope.ts` says where a control's bindings belong (voice, Orbiter, collection stage);
 * - `engine/learnFlow.ts` learns; `engine/slices.ts` loads and saves; `engine/lifecycle.ts` opens
 *   access and follows the ports and the voice in focus; `engine/indicators.ts` paints the badges;
 *   `engine/noteInputSlices.ts` keeps each dimension's MIDI From.
 *
 * MIDI is an active-voice surface: one device, the voice in focus — but a binding drives the tile it
 * was learned on, whichever is in focus.
 */
import { MIDI_SUPPORTED } from '../../config/Constants';
import { subscribeToAnyPanelChange } from '../../core/PanelManager';
import { MidiOverlayManager } from '../../ui/midi/MidiOverlayManager';
import { MidiIndicatorManager } from '../../ui/midi/MidiIndicatorManager';
import { MidiLearnUiController } from '../../ui/midi/MidiLearnUiController';
import { MidiContextMenu } from './contextMenu';
import { MidiConnectionManager } from './MidiConnectionManager';
import { forgetMidiSlices, onMidiIdentityChange } from './midiSliceSource';
import { ScopedMidiMap } from './ScopedMidiMap';
import { MIDI_CC_MOD_WHEEL } from 'entangled-worlds-orbiters-shared/notes';
import { endHeldMidiNote, monitorMidi, playMidi } from '../notes/notePlayer';
import { getT } from '../../i18n/index';
import notifications from '../../core/AppNotifications';
import { MidiDecoder } from './engine/decoder';
import type { MidiMessagePayload } from './MidiConnectionManager';
import type { TargetRegistration } from './engine/targets';
import type { CombinedConfig } from './engine/scope';
import { MidiScope } from './engine/scope';
import { BindingStore } from './engine/store';
import { MidiDispatch } from './engine/dispatch';
import { MidiTargets } from './engine/targets';
import { MidiIndicators } from './engine/indicators';
import { MidiSlices } from './engine/slices';
import { MidiRuntime } from './engine/runtime';
import { MidiLearnFlow } from './engine/learnFlow';
import { MidiLifecycle } from './engine/lifecycle';
import { installNoteInputSlices } from './engine/noteInputSlices';

export class MIDIController {
  /** The one page-long instance: constructing again hands it back. */
  static instance: MIDIController | null = null;

  scope!: MidiScope;
  bindings!: BindingStore;
  targets!: MidiTargets;
  /** The saved bindings, one slice per Orbiter or collection. */
  scopedMidiMap!: ScopedMidiMap;
  connectionManager!: MidiConnectionManager;
  lifecycle!: MidiLifecycle;
  /** The toast's Turn MIDI on is under way: one press at a time. */
  private turningOn = false;
  dispatcher!: MidiDispatch;
  overlayManager!: MidiOverlayManager;
  learnUiController!: MidiLearnUiController;
  contextMenu!: MidiContextMenu;
  indicatorManager!: MidiIndicatorManager;
  indicators!: MidiIndicators;
  slices!: MidiSlices;
  noteInputs!: ReturnType<typeof installNoteInputSlices>;
  runtime!: MidiRuntime;
  learn!: MidiLearnFlow;
  private _decoder!: MidiDecoder;

  constructor() {
    if (MIDIController.instance) {
      return MIDIController.instance;
    }
    this.scope = new MidiScope();
    this.bindings = new BindingStore();
    this.targets = new MidiTargets();
    this.scopedMidiMap = new ScopedMidiMap();
    this.connectionManager = new MidiConnectionManager();
    this._decoder = new MidiDecoder();

    this.lifecycle = new MidiLifecycle({
      ports: this.connectionManager,
      store: this.bindings,
      scope: this.scope,
      decoder: this._decoder,
      inputsChanged: () => this.noteInputs.notify(),
    });
    this.dispatcher = new MidiDispatch({
      store: this.bindings,
      scope: this.scope,
      descriptor: (widgetId) => this.targets.descriptor(widgetId),
      element: (widgetId) => this.targets.element(widgetId),
      parameters: () => this.lifecycle.parameters,
      feedback: () => this.lifecycle.bridge,
      source: this,
      onLayerTouched: (widgetId, record) => this.indicators.touched(widgetId, record),
    });

    this.overlayManager = new MidiOverlayManager({
      isElementMapped: (element: HTMLElement) => this.isElementMapped(element),
      onStartLearn: (element: HTMLElement) => this.startMidiLearnForElement(element),
      onOpenContextMenu: (event: Event, element: HTMLElement) => this.learn.openMenu(event, element),
    });
    this.learnUiController = new MidiLearnUiController({
      overlayManager: this.overlayManager,
      onEnter: () => this.learn.entered(),
      onExit: () => this.learn.exited(),
      onStartLearn: (element: HTMLElement, identifier: string) => this.learn.started(element, identifier),
    });
    this.contextMenu = new MidiContextMenu({
      onLearn: (payload) => this.learn.menuLearn(payload),
      onDelete: (payload) => this.learn.menuDelete(payload),
      onCancel: () => this.learn.menuCancelled(),
    });
    this.indicatorManager = new MidiIndicatorManager();
    this.indicators = new MidiIndicators({
      view: this.indicatorManager,
      store: this.bindings,
      scope: this.scope,
      element: (widgetId) => this.targets.element(widgetId),
      learning: () => this.learn.active,
      refreshOverlays: () => this.learnUiController.refreshOverlays(),
    });

    this.slices = new MidiSlices({
      slices: this.scopedMidiMap,
      scope: this.scope,
      targets: this.targets,
      keyOf: (descriptor) => this.runtime.keyOf(descriptor),
      loaded: () => this.runtime.hydrateAll(),
      settled: () => this.lifecycle.updateFeedback('mappings-load-final'),
    });
    this.noteInputs = installNoteInputSlices({
      scope: this.scope,
      slices: this.scopedMidiMap,
      loadOnce: (scopeKey) => this.slices.loadOnce(scopeKey),
      inputs: () => this.connectionManager.getConnectedInputs(),
    });
    this.runtime = new MidiRuntime({
      targets: this.targets,
      store: this.bindings,
      scope: this.scope,
      slices: this.scopedMidiMap,
      indicators: this.indicators,
      dispatch: this.dispatcher,
      loadOnce: (scopeKey) => this.slices.loadOnce(scopeKey),
      removeSaved: (identifier, key) => this.slices.remove(identifier, key),
      noteInputsChanged: () => this.noteInputs.notify(),
      bindingsChanged: (reason) => this.lifecycle.updateFeedback(reason),
      overlays: {
        ensure: (element) => this.learnUiController.ensureOverlayForElement(element),
        refresh: () => this.learnUiController.refreshOverlays(),
        refreshTints: () => this.overlayManager.refreshScopeTints?.(),
      },
      learning: () => this.learn.active,
    });
    this.learn = new MidiLearnFlow({
      view: this.learnUiController,
      menu: this.contextMenu,
      activated: () => this.lifecycle.activated,
      turnOn: () => {
        if (this.turningOn) return;
        this.turningOn = true;
        void this.activateMIDI().then(async () => {
          if (!this.lifecycle.activated) return;
          await this.loadPersistedMappings();
          // Learn opened another way meanwhile (M again): nothing more to open.
          if (!this.learnUiController.isActive) this.enableMidiLearn();
        }).finally(() => {
          this.turningOn = false;
        });
      },
      bind: (widgetId, binding, element, event) => {
        if (!this.runtime.bind(widgetId, binding)) return;
        this.slices.save({ element, identifier: widgetId, ...binding, event });
      },
      clear: (widgetId) => this.clearMidiMapping(widgetId),
      isActionTarget: (widgetId) => this.dispatcher.isActionTarget(widgetId),
      shown: (open) => {
        this.indicators.setVisible(open);
        if (open) this.indicators.startTracking();
        else this.indicators.stopTracking();
      },
    });

    // Someone else is at this browser: every binding held for the person who left goes.
    onMidiIdentityChange(() => this._identityChanged());
    // Single-Orbiter only: a collection tile's config goes out on its own voice's bus, not `window`.
    window.addEventListener('dataManager:configUpdated', (event) => this._configChanged(event as CustomEvent<{ combined?: CombinedConfig | null }>));
    document.addEventListener('orbiters:dimension-changed', () => this.runtime.dimensionChanged());
    this.contextMenu.attach();
    this.connectionManager.onMessage(this.handleMidiMessage);
    this.connectionManager.onStateChange((payload) => {
      const event = (payload?.rawEvent || payload) as { port?: MIDIPort | null };
      this.lifecycle.portChanged((event?.port || event) as { id?: string; type?: string; state?: string });
    });
    this.lifecycle.updateFeedback('init');
    void this.lifecycle.activateIfPermitted();
    void this.loadPersistedMappings();
    // A microtask on: PanelManager imports this module, and subscribing during its import would reach
    // its state before it exists. Any voice's panel changing re-places the learn overlays.
    queueMicrotask(() => {
      subscribeToAnyPanelChange(() => {
        if (!this.learn.active) return;
        this.indicators.setVisible(true);
        this.learnUiController.refreshOverlays();
      });
    });
    MIDIController.instance = this;
  }

  /** Whether MIDI access is open. */
  get isMIDIActivated(): boolean {
    return this.lifecycle.activated;
  }

  /** Whether learn mode is open. */
  get isMidiLearnModeActive(): boolean {
    return this.learn.active;
  }

  /** The voice in focus's ParameterManager: feedback follows it. */
  setParameterManager(parameterManager: object | null): void {
    this.lifecycle.setParameters(parameterManager);
  }

  /** A voice is going away: its manager is let go, and the voice focused next takes over. */
  releaseParameterManager(parameterManager: object | null): void {
    this.lifecycle.releaseParameters(parameterManager);
  }

  /** The collection's `voiceId → stage` lookup; in place before a stage's voice starts. */
  setSlotResolver(resolver: Parameters<MidiScope['setSlotResolver']>[0]): void {
    this.scope.setSlotResolver(resolver);
  }

  /** Drop the stage lookup, if `resolver` (when given) is still the one installed. */
  clearSlotResolver(resolver: Parameters<MidiScope['clearSlotResolver']>[0] = null): void {
    this.scope.clearSlotResolver(resolver);
  }

  /** The player's Collection/Orbiter choice for stage controls, in this collection. */
  setCollectionMappingContext(context: Parameters<MidiScope['setCollectionContext']>[0] = {}): void {
    if (this.scope.setCollectionContext(context)) this.runtime.scopeChanged();
  }

  /** Open MIDI access (from a gesture; `silent` for the load-time attempt). */
  activateMIDI(options?: { silent?: boolean }): Promise<void> {
    return this.lifecycle.activate(options);
  }

  /** Load every slice the page needs and hydrate every control from them. */
  loadPersistedMappings(force = false, combined: CombinedConfig | null = null): Promise<void> {
    if (!MIDI_SUPPORTED) return Promise.resolve();
    return this.slices.loadPresent(force, combined);
  }

  /**
   * Load the slices again from where they are kept, past this page's memo: something changed that this
   * page had no part in (the load-mappings dialog copied bindings in).
   */
  reloadPersistedMappings(): Promise<void> {
    forgetMidiSlices();
    this.noteInputs.forgetFetches();
    return this.loadPersistedMappings(true);
  }

  getActiveOrbiterId(): ReturnType<MidiScope['activeOrbiterId']> {
    return this.scope.activeOrbiterId();
  }

  getActiveCollectionId(): ReturnType<MidiScope['activeCollectionId']> {
    return this.scope.activeCollectionId(this.targets.allDescriptors());
  }

  /** A React control: registered from its typed record (see `engine/targets.ts`). */
  registerMidiLearnTarget(binding: TargetRegistration): void {
    if (!binding?.id || !binding.element || !binding.componentId) {
      console.warn('[MIDIController] registerMidiLearnTarget requires { id, element, componentId }.');
      return;
    }
    this.runtime.registerTarget(binding);
  }

  unregisterMidiLearnTarget(id: string): void {
    if (!id) return;
    this.learn.forget(id);
    this.runtime.unregister(id);
  }

  enableMidiLearn(): void {
    this.learn.open();
  }

  exitMidiLearnMode(): void {
    this.learn.close();
  }

  startMidiLearnForElement(element: HTMLElement): void {
    this.learn.learn(element);
  }

  isElementMapped(element: HTMLElement): boolean {
    return this.runtime.isMapped((element.id || element.getAttribute('data-value')) as string);
  }

  /** Clear a control's binding (its badge's dimension, or all of them), here and where it is kept. */
  clearMidiMapping(identifier: string): void {
    const badge = this.indicatorManager.getIndicatorElement(identifier)?.dataset ?? null;
    const removed = this.runtime.clear(identifier, badge);
    const t = getT();
    if (removed.length) {
      notifications.showToast(t('notifications.midiMappingCleared', { identifier }), 'success');
      removed.forEach((key) => this.slices.remove(identifier, key));
    } else {
      console.warn(`[MIDIController] No MIDI mapping found for '${identifier}'.`);
      notifications.showToast(t('notifications.midiMappingNotFound', { identifier }), 'error');
    }
  }

  /**
   * One message off the wire. The Monitor reads it first; bend and pressure always play; a key the
   * instrument is sounding ends there; in learn mode it is learned; a key or the mod wheel nobody
   * learned plays the instrument; everything else goes to its bindings.
   */
  handleMidiMessage = (message: Partial<MidiMessagePayload> | null | undefined): void => {
    if (!message) return;
    const rawEvent = (message.rawEvent || message) as { data?: ArrayLike<number> | null };
    const status = message.data?.status ?? rawEvent?.data?.[0] ?? 0;
    const data1 = message.data?.data1 ?? rawEvent?.data?.[1] ?? 0;
    const data2 = message.data?.data2 ?? rawEvent?.data?.[2] ?? 0;
    const device = { id: message.input?.id ?? message.sourceId ?? null, name: message.input?.name ?? null };
    monitorMidi(status, data1, data2, device);
    if ((status & 0xf0) === 0xe0 || (status & 0xf0) === 0xd0) {
      playMidi(status, data1, data2, device);
      return;
    }
    if (endHeldMidiNote(status, data1, data2, device)) return;
    const events = this._decoder.decode(device.id ?? 'unknown', status, data1, data2);
    if (!events.length) return;
    if (this.learn.listening) {
      this.learn.hear(events, rawEvent as { timeStamp?: number });
      return;
    }
    // `events[0]` is the key, or the 7-bit reading of the CC.
    const played = events[0];
    if ((played.type === 'note' || played.number === MIDI_CC_MOD_WHEEL) && !this.dispatcher.isLearned(events)) {
      if (playMidi(status, data1, data2, device)) return;
    }
    events.forEach((event) => this.dispatcher.dispatch(event));
  };

  /** The page's config changed (single-Orbiter): its slices load again. */
  private _configChanged(event: CustomEvent<{ combined?: CombinedConfig | null }> | null): void {
    const combined = event?.detail?.combined || null;
    if (combined) this.scope.combined = combined;
    this.dispatcher.forgetTakeover();
    void this.loadPersistedMappings(true, combined);
  }

  /**
   * Someone else is here: a gesture in its window, the loads in flight and every binding held belong
   * to the person who left. Every control is hydrated from nothing — which takes their badges and
   * routes off — and the arriving person's slices load.
   */
  private _identityChanged(): void {
    this.learn.cancel();
    this.slices.forgetInFlight();
    this.noteInputs.forgetFetches();
    this.scopedMidiMap.clear();
    this.bindings.clear();
    this.runtime.hydrateAll();
    void this.loadPersistedMappings(true);
  }
}

export const MIDIControllerInstance: MIDIController | null = MIDI_SUPPORTED ? new MIDIController() : null;
if (typeof window !== 'undefined') {
  (window as Window & { MIDIControllerInstance?: MIDIController | null }).MIDIControllerInstance = MIDIControllerInstance;
}
