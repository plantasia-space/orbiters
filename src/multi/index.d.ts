/**
 * Type declarations for the public package entry (`orbiters/multi`). Hand-maintained, and kept
 * beside src/multi/index.ts on purpose: a host's type checker reads only this file, so it never
 * loads this repo's sources into its own program (they type-check under this repo's configs and
 * ambient declarations, not the host's). tests/multi/packageEntry.test.ts checks that index.ts
 * still fits this surface. Types are deliberately
 * structural and conservative: only what a host needs to compose the realm is named; engine
 * internals stay `unknown`.
 */

/** Ordered voice descriptor (roster entry). The realm resolves the rest from the API. */
export interface VoiceEntry {
  /** The audio to play through its Orbiter. Without one, `orbiterId` is the Orbiter played on its own. */
  trackId?: string;
  trackVersion?: number;
  orbiterId?: string;
  entangledWorldId?: string;
  /**
   * A playback session to play instead (a draft the host previews before release). The voice's
   * registry entry then has `reloadPlaybackSession(changed)`, which the host calls after it patches
   * the session, so a new world or Orbiter loads without restarting the voice.
   */
  sessionId?: string;
  [key: string]: unknown;
}

/** Per-voice handle returned by a session factory. */
export interface VoiceSession {
  voiceId: string;
  start?: () => void | Promise<void>;
  suspend?: () => void;
  resume?: () => void;
  dispose?: () => void;
  [key: string]: unknown;
}

/** Cells the compositor renders into. The host owns the DOM and lends cells to the realm. */
export interface CellSource {
  acquireCell: (index: number, total: number) => HTMLElement | null;
  releaseCell?: (index: number) => void;
}

/** The realm's ONE renderer + canvas + render loop (ViewportCompositor). */
export interface RenderHost {
  renderer: unknown;
  canvas: HTMLCanvasElement;
  createCell: (index: number, total: number) => HTMLElement | null;
  addVoice: (args: { voiceId: string; cell: HTMLElement; controller: unknown }) => void;
  removeVoice: (voiceId: string) => void;
  renderOnce: () => void;
  /** Turn the realm's renderer savings on or off live. Settles once the renderer is swapped. */
  setPerformanceMode: (enabled: boolean) => Promise<void>;
  dispose: () => void;
}

export interface VoiceSessionContext {
  entry: VoiceEntry;
  index: number;
  total: number;
  isPrimary: boolean;
  host: unknown;
  outputNode: unknown;
  renderHost: RenderHost | null;
}

export interface MultiOrbiterApp {
  host: unknown;
  voices: VoiceSession[];
  renderHost: RenderHost | null;
  start: () => Promise<void>;
  dispose: () => void;
  addVoice: (entry: VoiceEntry, index?: number) => Promise<string | null>;
  removeVoice: (voiceId: string) => void;
}

export declare const MAX_CONCURRENT_VOICE_BOOTS: number;
export declare const VOICE_LOAD_TIMEOUT_MS: number;

export declare function createMultiOrbiterApp(opts: {
  roster: VoiceEntry[];
  makeVoiceSession: (ctx: VoiceSessionContext) => VoiceSession | null;
  createHost?: () => unknown;
  createRenderHost?: (() => RenderHost) | null;
  windowTarget?: EventTarget | null;
  documentTarget?: EventTarget | null;
}): MultiOrbiterApp;

export declare function createViewportCompositor(opts?: {
  cellSource?: CellSource | null;
  /** How pixels reach the screen: the displayed fixed canvas (default; full-screen stage layouts)
   *  or a per-cell blit canvas the DOM positions — required under scrolling content, where the
   *  fixed canvas trails the page. */
  presentation?: "fixed-overlay" | "per-cell";
  /** Start the realm with the renderer savings on — pixel ratio clamped to 1, shadow map off, the
   *  realm loop capped at 30fps. Omit: this factory reads the app's own preference. */
  performanceMode?: boolean;
}): RenderHost;

/** The host page's performance mode, handed to the engine it runs in-page (the in-page twin of
 *  `?performance=`). The host keeps and saves the setting itself; call again whenever it changes. */
export declare function applyHostPerformanceMode(value: boolean): void;

export declare function makeOrbiterVoiceSession(ctx: VoiceSessionContext): VoiceSession | null;

export declare function makeAudioVoiceSession(args: {
  entry: VoiceEntry;
  outputNode: unknown;
  transport?: unknown;
}): VoiceSession;

export declare const voiceRegistry: {
  getActive(): unknown;
  setActive(voiceId: string): void;
  all(): unknown[];
  onActiveChange(listener: (voice: unknown) => void): () => void;
  [key: string]: unknown;
};

export declare function initI18n(): Promise<unknown>;
