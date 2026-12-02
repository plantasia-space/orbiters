/**
 * @file src/light/lightOut.ts
 * @description Light out: a studio light follows the orbiter being played, the way the person set
 * it (`lightSettings.ts`): a cabin layer and a window layer, mixed.
 *
 * It LISTENS and never writes: the focused voice, the body its camera orbits, that body's z axis,
 * the star its scene shows, the picture it draws, the level of its sound, and the settings. A change marks the target stale; one microtask later the target is
 * read once (a pick moves the focus and then the axes), and a fade carries the light there, at most
 * about fifteen sends a second, stopping when it arrives. Nothing runs while nothing changes; the
 * one exception is a layer that follows the sound: a level has no event to wait for, so it is
 * listened to on that same rhythm, but only from the voice's own "playing" until its sound has
 * faded out after a pause or a stop (the engine's playback state says when).
 *
 * Loaded only by `lightOutGate`, and only where there is a light to speak to.
 */

import { voiceRegistry, type VoiceContext } from '../voice/VoiceRegistry';
import { getCameraFocus, resolveCameraAxes, subscribeCameraAxes, subscribeCameraFocus } from '../world/cameraFocus';
import { HOST_STAR_TEMPERATURE_KEY, loadStarLib, subscribeHostStar } from '../orbiter/play/setupStar';
import {
  LIGHT_OUT,
  LIGHT_RELEASED,
  brightnessFor,
  colourCss,
  fixtureAim,
  layerAim,
  lightStateFor,
  screenInput,
  stepToward,
  type Blackbody,
  type LightAim,
  type LightInputs,
  type LightState,
} from './lightState';
import { LAYER_NAMES, type LightFixture, type LightOutput, applyLightSettings, orbiterIdOf, dropPendingLightSave, flushLightSettings, getLightSettings, lookFor, subscribeLightSettings, type LayerName, type LightLook } from './lightSettings';
import { readScreenArea, type PictureFrame, type ScreenColour } from './screenRead';
import { IDENTIFY_FLASH_MS, attachLightControl, forgetLightControl, getLightControl, getLightLive, identifiedUntil, isLightControlWatched, isLightHeld, isLightLiveWatched, setLightInputsShown, setLightsShown, setLightStatus, type LightShown } from './lightControl';

/**
 * The desktop app's door to the lights. Each call answers with that light's status. An app that
 * drives lights one by one has `setLight` and says which `outputs` it has; an older app has only
 * `setState`, for its one Bluetooth lamp.
 */
export interface LightBridge {
  setState(state: LightState): Promise<string>;
  setLight?(id: string, output: LightOutput, state: LightState): Promise<string>;
  outputs?(): Promise<string[]>;
  /** Lets go of one light taken out of the list: what it lit goes dark. */
  forgetLight?(id: string): Promise<void>;
  release(): Promise<void>;
}

/** One light as this page drives it: where it is heading, where it is, and what it was last told. */
interface Driven {
  fixture: LightFixture;
  target: LightAim | null;
  current: LightAim | null;
  lastSent: string;
  lastSentAt: number;
  hopeless: boolean;
  /** Flashing to be found (identified): its state is said again once that is over. */
  flashing: boolean;
}

/** How often a DMX light's status is asked again while somebody looks at it. */
const STATUS_EVERY_MS = 1000;

/** Statuses after which asking again cannot help: this machine has no light to drive. */
const HOPELESS = new Set(['no-keys', 'exhausted']);

interface AxisSource {
  getNormalizedValue(name: string, dimensionId?: string | null): number | null;
  subscribe(controller: { onParameterChanged(): void }, name: string, priority?: number, dimensionId?: string | null): void;
  unsubscribe?(controller: { onParameterChanged(): void }, name: string): void;
}

/** The part of a voice's scene controller light out speaks to: the hook that hands over drawn frames. */
interface DrawnFrames {
  setDrawReader?(reader: ((renderer: DrawnRenderer, rect: PictureFrame | null) => void) | null): void;
}

interface DrawnRenderer {
  getContext(): Parameters<typeof readScreenArea>[0] & { drawingBufferWidth: number; drawingBufferHeight: number };
}

/** How far a channel of the picture, or the sound's level, must move to count as a change. */
const SCREEN_CHANGE = 0.01;

/** A playback-state change, as a voice's audio engine reports it. */
interface PlaybackChange {
  state?: string;
  stable?: boolean;
  transient?: boolean;
}

/** The part of a voice's audio engine light out reads: the level at its output, and when it plays. */
interface OutputLevel {
  getChannelLevel?(channel: 'output'): number;
  getPlaybackState?(): string;
  addPlaybackStateListener?(listener: (change: PlaybackChange) => void): () => void;
}

/**
 * What each layer's area of the picture shows right now, for whoever wants to look (the settings
 * dialog draws it). While somebody looks, the areas are read whether or not a light takes them, so
 * an area can be placed with the light off. One follower per page, so one of these.
 */
const seenNow: Partial<Record<LayerName, ScreenColour | null>> = {};
const seenListeners = new Set<() => void>();
const lookersChanged = new Set<() => void>();

/** The mean colour of a layer's area as last read (channels 0..1), or null. */
export const getScreenSeen = (name: LayerName): ScreenColour | null => seenNow[name] ?? null;

/** Look at what the areas show: called when one changes. Shaped for `useSyncExternalStore`. */
export function watchScreenSeen(listener: () => void): () => void {
  seenListeners.add(listener);
  lookersChanged.forEach((changed) => changed());
  return () => {
    seenListeners.delete(listener);
    lookersChanged.forEach((changed) => changed());
  };
}

const sceneOf = (voice: VoiceContext | null): { userData?: Record<string, unknown> } | null =>
  (voice?.worldController as { scene?: { userData?: Record<string, unknown> } } | undefined)?.scene ?? null;

/**
 * Start following, with the settings the account holds (`stored`). Returns the stop: it says a last state, lets go of the light and drops every
 * subscription.
 */
export async function startLightOut(bridge: LightBridge, stored?: unknown): Promise<(options?: { save?: boolean }) => void> {
  applyLightSettings(stored);
  // The colour curve is the star's own; without the library there is no star either, and every
  // temperature here is then inside the span that needs no curve.
  const blackbody: Blackbody = ((await loadStarLib()) as { blackbodyColor?: Blackbody } | null)?.blackbodyColor
    ?? (() => ({ r: 1, g: 1, b: 1 }));

  // A light goes out only where the app can take it: an older app has the Bluetooth lamp alone.
  const outputs = new Set(bridge.setLight && bridge.outputs ? await bridge.outputs().catch(() => ['bluetooth']) : ['bluetooth']);

  const detachControl = attachLightControl({ outputs: [...outputs], wake: () => refresh() });

  let stopped = false;
  let stale = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const driven = new Map<string, Driven>();

  /**
   * The lights this page drives: each one the app has an output for, and one Bluetooth lamp (there
   * is one lamp, so a second Bluetooth light would only fight the first). An older app: the first.
   */
  const fixtures = (): LightFixture[] => {
    let lamp = false;
    const all = getLightSettings().lights.filter((light) => {
      if (!outputs.has(light.output.kind)) return false;
      if (light.output.kind !== 'bluetooth') return true;
      return !lamp && (lamp = true);
    });
    return bridge.setLight ? all : all.slice(0, 1);
  };
  const drivenFor = (fixture: LightFixture): Driven => {
    let entry = driven.get(fixture.id);
    if (!entry) driven.set(fixture.id, (entry = { fixture, target: null, current: null, lastSent: '', lastSentAt: 0, hopeless: false, flashing: false }));
    // A light moved to another output: let go where it was, and say its state again where it is.
    if (JSON.stringify(entry.fixture.output) !== JSON.stringify(fixture.output)) {
      if (entry.lastSentAt) send(entry, LIGHT_RELEASED);
      entry.lastSent = '';
      entry.hopeless = false;
    }
    entry.fixture = fixture;
    return entry;
  };
  /** Whether a light takes a layer whose level follows the sound. */
  const followsSound = ({ takes }: LightFixture): boolean => {
    const { layers } = look();
    return LAYER_NAMES.some((name) => (takes === 'mix' || takes === name) && layers[name].on && layers[name].level.from === 'audio');
  };
  /** Every light there is to drive has said it can't be: nothing left to read or send. */
  const allHopeless = (): boolean => {
    const list = fixtures();
    return list.length > 0 && list.every((fixture) => driven.get(fixture.id)?.hopeless);
  };
  const lastSentAt = (): number => Math.max(0, ...[...driven.values()].map((entry) => entry.lastSentAt));
  /** The look in use: the focused Orbiter's own, or the person's default (also with nobody playing). */
  const look = (): LightLook => lookFor(getLightSettings(), orbiterIdOf(voiceRegistry.getActive()));

  /** A light's status from an answer: only for the light as it is now (a release on an output it has left says nothing about it). */
  const answered = (entry: Driven, output: LightOutput, status: string): void => {
    const { id } = entry.fixture;
    if (!stopped && driven.get(id) === entry && JSON.stringify(entry.fixture.output) === JSON.stringify(output)) setLightStatus(id, status);
  };

  /**
   * While somebody looks at the lights' status, a DMX light that is not being sent anything new
   * (held, settled) is asked again each second: its last state, which the desktop app keeps as it is,
   * answered with how its network is doing now. The Bluetooth lamp reports through its own sends.
   */
  let statusTimer: ReturnType<typeof setInterval> | null = null;
  const askStatuses = (): void => {
    for (const entry of driven.values()) {
      const { output } = entry.fixture;
      if (output.kind !== 'dmx' || !entry.lastSent || entry.hopeless || !bridge.setLight) continue;
      bridge.setLight(entry.fixture.id, output, JSON.parse(entry.lastSent) as LightState).then(
        (status) => answered(entry, output, status),
        () => answered(entry, output, 'error'),
      );
    }
  };
  const watchStatuses = (on: boolean): void => {
    if (on === (statusTimer !== null)) return;
    if (statusTimer !== null) clearInterval(statusTimer);
    statusTimer = on ? setInterval(askStatuses, STATUS_EVERY_MS) : null;
  };

  const send = (entry: Driven, state: LightState): void => {
    const said = JSON.stringify(state);
    if (entry.hopeless || said === entry.lastSent) return;
    entry.lastSent = said;
    entry.lastSentAt = Date.now();
    const { id, output } = entry.fixture;
    (bridge.setLight ? bridge.setLight(id, output, state) : bridge.setState(state)).then(
      (status) => {
        // Said for the light as it is now: a release on an output it has left says nothing about it.
        answered(entry, output, status);
        if (!HOPELESS.has(status) || entry.hopeless) return;
        entry.hopeless = true;
        // No light left to drive on this machine: stop listening and reading too, not only sending.
        if (allHopeless()) quiet();
      },
      () => {
        // It never arrived (the app refused it): the same state must be sayable again.
        if (entry.lastSent === said) entry.lastSent = '';
        answered(entry, output, 'error');
      },
    );
  };

  const tick = (): void => {
    timer = null;
    if (stopped) return;
    let moving = false;
    const now = Date.now();
    // What each light shows, said once after the loop, and only while somebody looks.
    const shown: Record<string, LightShown> | null = isLightLiveWatched() ? {} : null;
    const show = (entry: Driven): void => {
      if (shown && entry.current) shown[entry.fixture.id] = { color: colourCss(entry.current.colour, blackbody) };
    };
    for (const fixture of fixtures()) {
      const entry = drivenFor(fixture);
      // Identified: it flashes, bright and dim, whatever it follows or holds; then it goes on.
      const until = identifiedUntil(fixture.id, now);
      if (until !== null) {
        const bright = Math.floor((until - now) / IDENTIFY_FLASH_MS) % 2 === 0;
        send(entry, { on: true, intensity: bright ? 1 : 0.05, color: { kelvin: 5600 } });
        entry.flashing = true;
        moving = true;
        continue;
      }
      const flashed = entry.flashing;
      entry.flashing = false;
      // Held: it stays where it is (after a flash, where it was before it).
      if (isLightHeld(fixture.id)) {
        if (entry.current) {
          const state = lightStateFor(entry.current, fixture, blackbody);
          if (flashed) send(entry, state);
          show(entry);
        }
        continue;
      }
      const { target } = entry;
      // A light switched off here, that this page never drove, is not this page's to switch off.
      if (!target || (!fixture.on && !entry.lastSentAt)) continue;
      // The first word is never a jump: the light comes up from dark in its colour.
      const first = entry.current === null;
      const current = entry.current ?? { colour: target.colour, intensity: 0 };
      // A light that follows the sound goes UP with it at once: a beat is over before a fade would
      // get there. It still comes down softly, its colour still fades, and its first word still
      // comes up from dark.
      const from = audioOwner && !first && target.intensity > current.intensity && followsSound(fixture) ? { colour: current.colour, intensity: target.intensity } : current;
      const next = stepToward(from, target, blackbody);
      entry.current = { colour: next.colour, intensity: next.intensity };
      const state = lightStateFor(entry.current, fixture, blackbody);
      send(entry, state);
      show(entry);
      moving ||= !next.settled;
    }
    if (shown) setLightsShown(shown);
    if (moving) timer = setTimeout(tick, LIGHT_OUT.sendIntervalMs);
  };

  // What each layer's area of the picture shows, read a few times a second from the focused voice's
  // drawn frames, and only while a layer the light takes asks for it.
  const screen = seenNow;
  const heldColour: Partial<Record<LayerName, ScreenColour | null>> = {};
  let screenOwner: DrawnFrames | null = null;
  let screenReadAt = 0;
  /** The layers the light takes that ask for an input. None while the light is off. */
  const layersAsking = (input: 'screen' | 'audio'): LayerName[] => {
    const { layers } = look();
    const lit = fixtures().filter((fixture) => fixture.on);
    return LAYER_NAMES.filter((name) => {
      const layer = layers[name];
      return layer.on && lit.some(({ takes }) => takes === 'mix' || takes === name) && (layer.level.from === input || (input === 'screen' && layer.colour.from === 'screen'));
    });
  };
  /** The layers whose area is read: those the light takes, and every one on the picture while somebody looks. */
  const layersRead = (): LayerName[] => {
    if (!seenListeners.size) return layersAsking('screen');
    const { layers } = look();
    return LAYER_NAMES.filter((name) => layers[name].colour.from === 'screen' || layers[name].level.from === 'screen');
  };
  const layersOnScreen = layersRead;

  // How loud the focused voice is, looked at on the one rhythm while a layer asks for it, from the
  // voice's "playing" until its sound has faded out after it stops. It rises with the sound at once
  // and falls over a few looks, so a beat is long enough to see.
  let audio: number | null = null;
  let audioOwner: OutputLevel | null = null;
  let audioPlaying = false;
  let audioUnsub: (() => void) | null = null;
  let audioTimer: ReturnType<typeof setInterval> | null = null;
  let held = 0;
  const listenAudio = (on: boolean): void => {
    if (on === (audioTimer !== null)) return;
    if (audioTimer !== null) clearInterval(audioTimer);
    audioTimer = on ? setInterval(hearAudio, LIGHT_OUT.sendIntervalMs) : null;
  };
  const hearAudio = (): void => {
    const raw = audioOwner?.getChannelLevel?.('output');
    const heard = typeof raw === 'number' && Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
    held = Math.max(heard, held * LIGHT_OUT.audioRelease);
    if (held < SCREEN_CHANGE) held = 0;
    // Stopped, and its sound gone: nothing more to hear until it plays again.
    if (!audioPlaying && held === 0) listenAudio(false);
    // Said only when it moved enough to see, and always when it reaches silence.
    if (Math.abs(held - (audio ?? 0)) < SCREEN_CHANGE && (held > 0 || !audio)) return;
    audio = held;
    // Said on this very look, not on the next send: while the sound is followed, hearing it IS the
    // rhythm (one clock, so still never more often than the one rate).
    read();
    if (timer) clearTimeout(timer);
    tick();
  };
  const playbackChanged = (change: PlaybackChange): void => {
    if (change.transient || !change.stable) return;
    audioPlaying = change.state === 'playing';
    // A pause or a stop lets the listening run on until the sound has faded (hearAudio ends it).
    if (audioPlaying) listenAudio(true);
  };
  /** Whether the sound is heard: a layer the light takes asks for it, or any layer does while somebody looks (its meter). */
  const soundAsked = (): boolean => layersAsking('audio').length > 0
    || (isLightLiveWatched() && LAYER_NAMES.some((name) => look().layers[name].level.from === 'audio'));
  const followAudio = (source: OutputLevel | null): void => {
    const next = source?.getChannelLevel && source.addPlaybackStateListener && soundAsked() ? source : null;
    if (next === audioOwner) return;
    audioUnsub?.();
    audioUnsub = null;
    audioOwner = next;
    // Silent until heard: a light that follows the sound starts dark, never at full.
    audio = next ? 0 : null;
    held = 0;
    audioPlaying = next?.getPlaybackState?.() === 'playing';
    listenAudio(audioPlaying);
    if (next?.addPlaybackStateListener) audioUnsub = next.addPlaybackStateListener(playbackChanged);
  };
  const readScreen = (renderer: DrawnRenderer, rect: PictureFrame | null): void => {
    const now = performance.now();
    if (now - screenReadAt < LIGHT_OUT.sendIntervalMs) return;
    screenReadAt = now;
    const gl = renderer.getContext();
    const frame = rect ?? { x: 0, y: 0, width: gl.drawingBufferWidth, height: gl.drawingBufferHeight };
    let changed = false;
    // Two layers looking at the same area are one look.
    const looks = new Map<string, ScreenColour | null>();
    for (const name of layersOnScreen()) {
      const { area } = look().layers[name];
      const key = `${area.x}/${area.y}/${area.size}`;
      if (!looks.has(key)) looks.set(key, readScreenArea(gl, frame, area));
      const seen = looks.get(key) ?? null;
      const before = screen[name];
      const moved = !seen !== !before || (!!seen && !!before && Math.max(
        Math.abs(seen.r - before.r), Math.abs(seen.g - before.g), Math.abs(seen.b - before.b),
      ) > SCREEN_CHANGE);
      // Kept as it was unless it moved: what a looker holds stays the same object until it changes.
      if (moved) screen[name] = seen;
      changed ||= moved;
    }
    if (!changed) return;
    refresh();
    seenListeners.forEach((listener) => listener());
  };
  const followScreen = (source: DrawnFrames | null): void => {
    const next = source?.setDrawReader && layersOnScreen().length ? source : null;
    if (next === screenOwner) return;
    screenOwner?.setDrawReader?.(null);
    screenOwner = next;
    // What was last seen stays until a new picture is read: a picture that stops being drawn (the
    // 3D off, the window hidden) leaves the light where it was, and a new one takes over in one look.
    next?.setDrawReader?.(readScreen);
  };

  // The z axis of the body the camera is on, of the focused voice: re-bound when either changes.
  let axisOwner: AxisSource | null = null;
  let axisDimension: string | null = null;
  const axisController = { onParameterChanged: () => refresh() };
  const followAxis = (source: AxisSource | null, dimension: string | null): void => {
    if (source === axisOwner && dimension === axisDimension) return;
    axisOwner?.unsubscribe?.(axisController, 'z');
    axisOwner = source;
    axisDimension = dimension;
    source?.subscribe(axisController, 'z', Infinity, dimension);
  };

  const inputsOf = (voice: VoiceContext): LightInputs => {
    const parameters = (voice.parameterManager as AxisSource | undefined) ?? null;
    const dimension = resolveCameraAxes(parameters, voice.id);
    followAxis(parameters, dimension);
    const temperature = sceneOf(voice)?.userData?.[HOST_STAR_TEMPERATURE_KEY];
    const starK = typeof temperature === 'function' ? Number(temperature()) : 0;
    const seen: LightInputs['screen'] = {};
    for (const name of LAYER_NAMES) {
      const said = screenInput(screen[name] ?? null);
      // A picture gone dark has no colour to say: the last one it had stays.
      if (said?.colour) heldColour[name] = said.colour;
      seen[name] = said && { colour: said.colour ?? heldColour[name] ?? null, level: said.level };
    }
    return {
      starK: Number.isFinite(starK) && starK > 0 ? starK : null,
      focus: getCameraFocus(voice.id),
      closeness: parameters?.getNormalizedValue('z', dimension) ?? null,
      audio,
      screen: seen,
    };
  };

  const read = (): void => {
    stale = false;
    if (stopped || allHopeless()) return;
    const voice = voiceRegistry.getActive();
    if (!voice) followAxis(null, null);
    followScreen(voice ? (voice.worldController as DrawnFrames | undefined) ?? null : null);
    followAudio(voice ? (voice.audioEngine as OutputLevel | undefined) ?? null : null);
    // Nobody playing: each layer is the light set on it, so the room keeps its base light.
    const inputs = voice ? inputsOf(voice) : null;
    const lights = fixtures();
    for (const fixture of lights) drivenFor(fixture).target = fixtureAim(look(), fixture, inputs, blackbody);
    // Somebody looks: what each layer says now, the star and the sound, for the dialog to show.
    if (isLightLiveWatched()) {
      const layers: Partial<Record<LayerName, LightShown>> = {};
      for (const name of LAYER_NAMES) {
        const layer = look().layers[name];
        const aim = layerAim(layer, name, inputs);
        const from = layer.level.from;
        const input = !inputs || from === 'set' ? null
          : from === 'closeness' ? brightnessFor(inputs.focus, inputs.closeness)
            : from === 'screen' ? inputs.screen[name]?.level ?? 0
              : inputs.audio ?? 0;
        layers[name] = { color: colourCss(aim.colour, blackbody), input };
      }
      const starK = inputs?.starK ?? null;
      setLightInputsShown({ layers, starK, starColor: starK ? colourCss({ kelvin: starK, gm: 0 }, blackbody) : null });
    }
    // A light in the list this page does not drive says why: no such output here, or a second lamp.
    const listed = getLightSettings().lights;
    for (const light of listed) {
      if (!lights.includes(light)) setLightStatus(light.id, outputs.has(light.output.kind) ? 'second-lamp' : 'unsupported');
      else if (!driven.get(light.id)?.lastSentAt) setLightStatus(light.id, null);
    }
    // A light taken out of the list (or moved to an output the app lacks) is let go where it was driven.
    for (const [id, entry] of driven) {
      if (lights.some((fixture) => fixture.id === id)) continue;
      if (entry.lastSentAt) {
        send(entry, LIGHT_RELEASED);
        bridge.forgetLight?.(id).catch(() => {});
      }
      driven.delete(id);
    }
    // A light gone from the list takes its status and hold along: its id may be given again.
    const known = new Set(listed.map((light) => light.id));
    const { status, held } = getLightControl();
    for (const id of new Set([...Object.keys(status), ...held])) if (!known.has(id)) forgetLightControl(id);
    const gone = Object.keys(getLightLive().lights).filter((id) => !known.has(id));
    if (gone.length) setLightsShown(Object.fromEntries(gone.map((id) => [id, null])));
    watchStatuses(isLightControlWatched() && [...driven.values()].some((entry) => entry.fixture.output.kind === 'dmx' && entry.lastSentAt > 0));
    if (timer === null) timer = setTimeout(tick, Math.max(0, lastSentAt() + LIGHT_OUT.sendIntervalMs - Date.now()));
  };

  /** One read per tick, whatever number of things changed in it. */
  function refresh(): void {
    if (stale || stopped) return;
    stale = true;
    queueMicrotask(read);
  }

  const ofActiveVoice = (voiceId: string): void => {
    if (voiceId === voiceRegistry.getActive()?.id) refresh();
  };
  const unsubs = [
    voiceRegistry.onActiveChange(() => refresh()),
    subscribeCameraFocus(ofActiveVoice),
    subscribeCameraAxes(ofActiveVoice),
    subscribeHostStar((scene) => {
      if (scene && scene === sceneOf(voiceRegistry.getActive())) refresh();
    }),
    subscribeLightSettings(() => refresh()),
    // Somebody started or stopped looking at the areas: which of them are read may change.
    (() => {
      lookersChanged.add(refresh);
      return () => lookersChanged.delete(refresh);
    })(),
    // The voice's audio engine arrives after the voice, and a rebuilt one replaces it.
    voiceRegistry.onAudioEngineAssigned((context) => ofActiveVoice(context.id)),
  ];
  /** Drop every subscription, reader and timer. */
  function quiet(): void {
    unsubs.splice(0).forEach((unsub) => unsub());
    watchStatuses(false);
    followAxis(null, null);
    followScreen(null);
    followAudio(null);
    if (timer) clearTimeout(timer);
    timer = null;
    for (const name of LAYER_NAMES) delete seenNow[name];
    seenListeners.forEach((listener) => listener());
  }
  refresh();

  return ({ save = true }: { save?: boolean } = {}) => {
    if (stopped) return;
    stopped = true;
    quiet();
    detachControl();
    // Somebody else signed in: what was waiting to be saved was not theirs.
    if (save) flushLightSettings();
    else dropPendingLightSave();
    // A light this page never drove is not this page's to turn off.
    if (!lastSentAt()) return;
    for (const entry of driven.values()) if (entry.lastSentAt) send(entry, LIGHT_RELEASED);
    bridge.release().catch(() => {});
  };
}
