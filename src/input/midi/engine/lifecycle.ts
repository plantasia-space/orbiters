/**
 * @file src/input/midi/engine/lifecycle.ts
 * @description MIDI access, the ports coming and going, and the feedback bridge on the voice in focus.
 *
 * Access is opened by a gesture (learn mode, the MIDI panel), which keeps the permission prompt off
 * mobile and off anyone who never used a controller — or at load, silently, on a browser that has
 * already granted it, so saved bindings work without a trip through learn mode.
 *
 * Feedback (lights, motorized faders) is sent only while an output is connected and something is
 * bound; the bridge follows the voice in focus, one at a time.
 */
import notifications from '../../../core/AppNotifications';
import { getT } from '../../../i18n/index';
import { voiceRegistry } from '../../../voice/VoiceRegistry';
import { createDebugLog } from '../../../utils/debugLog';
import { releaseMidiDevice } from '../../notes/notePlayer';
import { MidiFeedbackBridge, hasConnectedMidiOutputs, type FeedbackParameters } from './feedback';
import { feedbackMappings, type BindingStore } from './store';
import type { MidiScope } from './scope';
import type { MidiDecoder } from './decoder';
import { prefsBag } from '../../../config/deviceStorage';

const debug = createDebugLog('__DEBUG_MIDI', '[MIDI]');

/** In an embed, a failed activation is said once per browser, not on every gesture. */
const ACTIVATION_FAILED_KEY = 'orbiters.midiActivationFailedNotified';
let activationFailedSaid = false;

const inFrame = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

const activationFailureAlreadySaid = (): boolean => {
  if (activationFailedSaid) return true;
  return prefsBag.getItem(ACTIVATION_FAILED_KEY) === '1';
};

const rememberActivationFailureSaid = (): void => {
  activationFailedSaid = true;
  prefsBag.setItem(ACTIVATION_FAILED_KEY, '1');
};

/** The ports (`MidiConnectionManager.ts`), as much of them as this drives. */
export interface MidiPorts {
  ensureAccess(): Promise<unknown>;
  getConnectedOutputs(): unknown[];
  send(payload: { outputId?: string | null; messages: number[][] }): boolean;
}

type FlagWindow = Window & { __DEBUG_MIDI?: boolean };

export interface LifecycleDeps {
  ports: MidiPorts;
  store: BindingStore;
  scope: MidiScope;
  decoder: MidiDecoder;
  /** The connected inputs changed (the MIDI From selector lists them). */
  inputsChanged(): void;
}

export class MidiLifecycle {
  activated = false;
  /** The voice in focus's parameters, and the bridge echoing them. */
  parameters: object | null = null;
  bridge: MidiFeedbackBridge | null = null;
  private emitting = false;
  /** The binding store's parameter set the bridge last followed (-1: none yet). */
  private followedVersion = -1;

  constructor(private readonly deps: LifecycleDeps) {}

  /** Open MIDI access. `silent`: a load-time attempt, with no gesture behind it to tell of a failure. */
  async activate({ silent = false } = {}): Promise<void> {
    if (this.activated) {
      this.updateFeedback('midi-activated');
      return;
    }
    try {
      await this.deps.ports.ensureAccess();
      this.activated = true;
      this.updateFeedback('midi-activated');
    } catch (error) {
      if (silent) {
        debug('MIDI access at load failed — left to the gesture path:', error);
        return;
      }
      if (!inFrame() || !activationFailureAlreadySaid()) {
        notifications.showToast(getT()('notifications.midiActivationFailed', { error: (error as Error).message }), 'error');
        if (inFrame()) rememberActivationFailureSaid();
      }
    }
  }

  /** At load: open access only where the browser already granted it (asking never prompts). */
  async activateIfPermitted(): Promise<void> {
    try {
      const status = await navigator.permissions?.query?.({ name: 'midi' as PermissionName });
      if (status?.state === 'granted') await this.activate({ silent: true });
    } catch {
      // No `midi` permission name here: access stays with the gesture.
    }
  }

  /** A port came or went. A keyboard unplugged mid-note would leave its notes sounding: they end with it. */
  portChanged(port: { id?: string; type?: string; state?: string } | null | undefined): void {
    if (!port) return;
    if (port.type === 'input' && port.state === 'disconnected' && port.id) {
      releaseMidiDevice(port.id);
      this.deps.decoder.release(port.id);
    }
    if (port.type === 'input') this.deps.inputsChanged();
    this.updateFeedback('port-state');
  }

  /** Feedback goes out while an output is connected and something is bound. */
  updateFeedback(reason = ''): void {
    const next = hasConnectedMidiOutputs(this.deps.ports) && this.deps.store.size > 0;
    if (this.emitting !== next) {
      this.emitting = next;
      if (typeof window !== 'undefined' && (window as FlagWindow).__DEBUG_MIDI) {
        console.debug(`[MIDI] feedback ${next ? 'enabled' : 'disabled'}${reason ? ` (${reason})` : ''}`);
      }
    }
    // Exactly the parameters some binding shows are followed, whenever that set changes — after
    // `emitting` is settled, so the value a new subscription replays reaches the controller. By name:
    // whose binding it is (every Orbiter has x/y/z) is decided at send time, by `mappingsFor`.
    const version = this.deps.store.parameterVersion;
    if (this.bridge && this.followedVersion !== version) {
      this.followedVersion = version;
      this.bridge.follow(this.deps.store.parameterIds());
    }
  }

  /** Whether a binding belongs to the voice whose parameters these are (a voice-less one always does). */
  private readonly ownsVoice = (voiceId: string | null): boolean =>
    voiceId ? this.deps.scope.parametersFor(voiceId, null) === this.parameters : true;

  /**
   * The voice in focus's parameters: the bridge is rebuilt on them, so feedback never stays bound to
   * a voice that lost focus. The same manager again changes nothing.
   */
  setParameters(parameters: object | null): void {
    if (parameters !== this.parameters) {
      this.bridge?.deactivate();
      this.bridge = null;
      this.followedVersion = -1;
      this.parameters = parameters;
      if (parameters) {
        this.bridge = new MidiFeedbackBridge({
          parameterManager: parameters as FeedbackParameters,
          // This voice's bindings only: a tile's binding shows here only while its voice holds these.
          mappingsFor: (parameterId: string) => feedbackMappings(this.deps.store.forParameter(parameterId), this.ownsVoice),
          connectionManager: this.deps.ports,
          shouldEmit: () => this.emitting,
        });
      }
    }
    this.updateFeedback('param-manager-set');
  }

  /**
   * A voice is going away: if it holds the parameters, they are let go, so the page-long controller
   * does not keep it alive. The voice focused next takes over once the removal is over; a page
   * closing has none left, and builds nothing.
   */
  releaseParameters(parameters: object | null): void {
    if (!parameters || parameters !== this.parameters) return;
    this.setParameters(null);
    queueMicrotask(() => {
      const next = voiceRegistry.getActive()?.parameterManager;
      if (!this.parameters && next && next !== parameters) this.setParameters(next);
    });
  }
}
