/**
 * @file src/input/midi/engine/learnFlow.ts
 * @description MIDI learn: the mode, the control being learned, and the gesture that binds it.
 *
 * A key binds at once. A knob is watched for a short window (`LEARN_WINDOW_MS`), so what is learned is
 * the resolution it really sends (a 14-bit pair, an NRPN, a plain CC, an endless encoder and how it
 * counts); a slowly turned one gets one longer window. Moving to another control, leaving learn mode,
 * the control going away or someone else sitting down drops a gesture still in its window.
 */
import notifications from '../../../core/AppNotifications';
import { getT } from '../../../i18n/index';
import { LEARN_WINDOW_MS, LEARN_WINDOW_SLOW_MS, MidiLearnCapture } from './learn';
import type { MidiBinding, MidiControlEvent } from './binding';
import { tutorialSignal } from '../../../utils/tutorialSignal';

/** The learn overlays (`ui/midi/MidiLearnUiController.ts`), as much of them as this drives. */
export interface LearnView {
  enable(): boolean;
  disable(): boolean;
  startLearnForElement(element: HTMLElement): void;
  unhighlightWidget(id: string): void;
  refreshOverlays(): void;
}

export interface LearnMenu {
  open(event: Event, element: HTMLElement): void;
  close(): void;
}

export interface LearnDeps {
  view: LearnView;
  menu: LearnMenu;
  /** Whether MIDI access is open (learn needs it). */
  activated(): boolean;
  /** Open MIDI access, then learn mode (the offer made when learn is asked for with MIDI off). */
  turnOn(): void;
  /** Bind a control to what learn heard, and save it. */
  bind(widgetId: string, binding: MidiBinding, element: HTMLElement, event: unknown): void;
  /** Clear a control's binding (the menu's Delete). */
  clear(widgetId: string): void;
  /** A control that reads positions itself (an encoder learns there as a plain CC). */
  isActionTarget(widgetId: string): boolean;
  /** Learn mode opened or closed: the badges show, and track their controls, only while it is open. */
  shown(open: boolean): void;
}

const idOf = (element: HTMLElement) => element.id || element.getAttribute('data-value') || '';

export class MidiLearnFlow {
  /** Whether learn mode is open. */
  active = false;
  /** The control being learned, if one was picked. */
  widget: HTMLElement | null = null;
  /** The id of the control learn is for. */
  param: string | null = null;
  private readonly capture = new MidiLearnCapture();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private capturing: HTMLElement | null = null;
  private lastEvent: unknown = null;

  constructor(private readonly deps: LearnDeps) {}

  /** Whether a message now belongs to learn rather than to the bindings. */
  get listening(): boolean {
    return this.active && this.widget !== null;
  }

  /** Open learn mode (the overlays over every mappable control). */
  open(): void {
    if (!this.deps.activated()) {
      // Never a dead end: the toast offers to turn MIDI on, which opens learn once it is.
      const t = getT();
      notifications.showToast((t('notifications.midiLearnNotActivated') as string) || 'MIDI is off. MIDI learn needs it', 'info', 10000, null, {
        label: (t('notifications.midiTurnOn') as string) || 'Turn MIDI on',
        onClick: () => this.deps.turnOn(),
      });
      return;
    }
    if (this.deps.view.enable()) {
      notifications.showToast(getT()('notifications.midiLearnActivated'), 'info', undefined, 'midi-learn');
      this.deps.shown(true);
    }
  }

  close(): void {
    if (this.deps.view.disable()) {
      const toasts = document.getElementById('toast-container');
      if (toasts) toasts.innerHTML = '';
    }
  }

  /** Learn a control (its overlay was clicked). */
  learn(element: HTMLElement | null): void {
    if (element) this.deps.view.startLearnForElement(element);
  }

  /** The overlays opened learn mode. */
  entered(): void {
    this.reset(true);
  }

  /** The overlays closed learn mode. */
  exited(): void {
    this.reset(false);
  }

  /** The overlays picked a control to learn: a new gesture, nothing heard before carries over. */
  started(element: HTMLElement | null, identifier: string | null): void {
    if (!element || !identifier) return;
    this.cancel();
    this.widget = element;
    this.param = identifier;
    this.active = true;
    // Shown on every control learned: the player can close it to mute it.
    notifications.showToast(`Perform a MIDI action to assign it to '${identifier}'.`, 'info', undefined, 'midi-learn');
  }

  /** A control is going away: learning it ends. */
  forget(widgetId: string): void {
    if (this.widget && this.widget.id === widgetId) {
      this.widget = null;
      this.param = null;
    }
  }

  /** A learn gesture's messages. */
  hear(events: MidiControlEvent[], rawEvent: { timeStamp?: number } | null): void {
    if (this.capturing !== this.widget) {
      this.cancel();
      this.capturing = this.widget;
    }
    this.lastEvent = rawEvent;
    const time = Number.isFinite(rawEvent?.timeStamp) ? (rawEvent?.timeStamp as number) : performance.now();
    const decided = this.capture.push(events, time);
    if (decided) {
      this.finish(decided);
      return;
    }
    if (this.capture.started && !this.timer) this.arm(LEARN_WINDOW_MS, true);
  }

  /** Drop a gesture still in its window. */
  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.capture.reset();
    this.capturing = null;
  }

  /** The context menu: open it on a mappable control. */
  openMenu(event: Event, element: HTMLElement): void {
    if (!element?.hasAttribute?.('data-automatable') && !element?.hasAttribute?.('data-midi-controllable')) {
      console.warn('[MIDI] Unknown element type for MIDI Learn context menu.');
      return;
    }
    this.param = idOf(element) || null;
    this.deps.menu.open(event, element);
  }

  /** The context menu's Learn. */
  menuLearn({ widget }: { widget?: HTMLElement | null }): void {
    if (!widget) {
      notifications.showToast('Select a widget or parameter first.', 'warning');
      return;
    }
    this.learn(widget);
    this.deps.menu.close();
  }

  /** The context menu's Delete. */
  menuDelete({ widget, param }: { widget?: HTMLElement | null; param?: string | null }): void {
    const id = widget?.id || param;
    if (!id) {
      notifications.showToast('Select a widget or parameter first.', 'warning');
      return;
    }
    this.deps.clear(id);
    this.deps.menu.close();
  }

  /** The context menu closed without a choice. */
  menuCancelled(): void {
    if (this.param) this.deps.view.unhighlightWidget(this.param);
    this.param = null;
  }

  private reset(open: boolean): void {
    this.cancel();
    this.active = open;
    this.param = null;
    this.widget = null;
    this.deps.menu.close();
    this.deps.shown(open);
  }

  /** Close the window in `ms`; a slow knob may get one longer window to show what it is. */
  private arm(ms: number, mayExtend: boolean): void {
    this.timer = setTimeout(() => {
      this.timer = null;
      if (mayExtend && this.capture.wantsMore()) {
        this.arm(LEARN_WINDOW_SLOW_MS - LEARN_WINDOW_MS, false);
        return;
      }
      const binding = this.capture.decide();
      if (binding) this.finish(binding);
    }, ms);
  }

  private finish(binding: MidiBinding): void {
    const element = this.capturing;
    const event = this.lastEvent;
    this.cancel();
    this.lastEvent = null;
    // Learn was left, or moved to another control, while the window was open: nothing to bind.
    if (!element || !this.active || element !== this.widget) return;
    const widgetId = idOf(element);
    // A kick, toggle, select or relayed value reads positions itself: an encoder's steps would land on
    // it as positions, so it keeps the control as the plain CC it is.
    const learned = binding.encoding && this.deps.isActionTarget(widgetId) ? { channel: binding.channel, cc: binding.cc, type: binding.type } : binding;
    this.deps.bind(widgetId, learned, element, event);
    tutorialSignal('orbiter-midi-learned');
    this.deps.view.unhighlightWidget(widgetId);
    this.widget = null;
  }
}
