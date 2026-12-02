/**
 * The play-only embed contract, v1: how a page that frames an orbiter or a world plays it and
 * hears back. The same file lives in entangled-worlds (`src/embed/contract.ts`); keep them equal.
 *
 * Anyone may frame a public or unlisted item, so nothing here is private and nothing here signs in:
 * - in (from the framing page): hello, play, pause, stop, volume;
 * - out (to the framing page): ready, play-state, error, height.
 *
 * Inbound messages count only when they come from `window.parent`. Outbound ones go to `'*'`, which
 * is safe because they carry no more than a word, a number or a public error code.
 */

export const EMBED_VERSION = 1;

const PREFIX = 'ps-embed:';

export const EMBED_IN = {
  HELLO: `${PREFIX}hello`,
  PLAY: `${PREFIX}play`,
  PAUSE: `${PREFIX}pause`,
  STOP: `${PREFIX}stop`,
  VOLUME: `${PREFIX}volume`,
} as const;

export const EMBED_OUT = {
  READY: `${PREFIX}ready`,
  PLAY_STATE: `${PREFIX}play-state`,
  ERROR: `${PREFIX}error`,
  HEIGHT: `${PREFIX}height`,
} as const;

/** What is framed: a full orbiter, a world, or one module (the docs' "Try it"). */
export type EmbedKind = 'orbiter' | 'world' | 'module';

/** Public error codes. No stack, no server message. */
export type EmbedErrorCode = 'not-found' | 'not-public' | 'load-failed' | 'audio-blocked' | 'unsupported-version';

export type EmbedCommand =
  | { type: typeof EMBED_IN.HELLO; v: number }
  | { type: typeof EMBED_IN.PLAY }
  | { type: typeof EMBED_IN.PAUSE }
  | { type: typeof EMBED_IN.STOP }
  | { type: typeof EMBED_IN.VOLUME; volume: number };

export type EmbedEvent =
  | { type: typeof EMBED_OUT.READY; v: number; kind: EmbedKind; playing: boolean }
  | { type: typeof EMBED_OUT.PLAY_STATE; v: number; playing: boolean }
  | { type: typeof EMBED_OUT.ERROR; v: number; code: EmbedErrorCode }
  | { type: typeof EMBED_OUT.HEIGHT; v: number; height: number };

/** Read one inbound message. Anything malformed or unknown is `null`, never thrown. */
export function parseEmbedCommand(data: unknown): EmbedCommand | null {
  if (!data || typeof data !== 'object') return null;
  const { type } = data as { type?: unknown };
  switch (type) {
    case EMBED_IN.HELLO: {
      const v = Number((data as { v?: unknown }).v);
      return { type, v: Number.isInteger(v) && v > 0 ? v : EMBED_VERSION };
    }
    case EMBED_IN.PLAY:
    case EMBED_IN.PAUSE:
    case EMBED_IN.STOP:
      return { type };
    case EMBED_IN.VOLUME: {
      const raw = (data as { volume?: unknown }).volume;
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
      return { type, volume: Math.min(1, Math.max(0, raw)) };
    }
    default:
      return null;
  }
}

/** What the framed app does for each command. Each may be async; a throw becomes `load-failed`. */
export interface EmbedHandlers {
  kind: EmbedKind;
  isPlaying: () => boolean;
  play?: () => unknown;
  pause?: () => unknown;
  stop?: () => unknown;
  setVolume?: (volume: number) => unknown;
}

export interface EmbedFrame {
  /** Tell the framing page the item is ready. Call once, when it can play. Repeated on hello. */
  ready: () => void;
  /** Tell the framing page playback started or stopped. Repeats of the same state are dropped. */
  playState: (playing: boolean) => void;
  error: (code: EmbedErrorCode) => void;
  height: (height: number) => void;
  dispose: () => void;
}

type Target = Pick<Window, 'postMessage'>;
type MessageSource = Pick<Window, 'addEventListener' | 'removeEventListener'>;

function framingParent(): Target | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.parent && window.parent !== window ? window.parent : null;
  } catch {
    return null;
  }
}

/**
 * Speak the contract with the framing page. Returns a no-op frame when the page is not framed, so
 * callers never branch on it.
 */
export function openEmbedFrame(
  handlers: EmbedHandlers,
  { parent = framingParent(), host = typeof window !== 'undefined' ? window : null }: { parent?: Target | null; host?: MessageSource | null } = {},
): EmbedFrame {
  if (!parent || !host) {
    return { ready() {}, playState() {}, error() {}, height() {}, dispose() {} };
  }

  let isReady = false;
  let lastPlaying: boolean | null = null;
  let lastHeight = -1;

  const post = (event: EmbedEvent) => parent.postMessage(event, '*');
  const postReady = () => post({ type: EMBED_OUT.READY, v: EMBED_VERSION, kind: handlers.kind, playing: Boolean(handlers.isPlaying()) });

  const run = async (fn: (() => unknown) | undefined) => {
    if (!fn) return;
    try {
      await fn();
    } catch {
      post({ type: EMBED_OUT.ERROR, v: EMBED_VERSION, code: 'load-failed' });
    }
  };

  const onMessage = (event: MessageEvent) => {
    if (event.source !== parent) return;
    const command = parseEmbedCommand(event.data);
    if (!command) return;
    switch (command.type) {
      case EMBED_IN.HELLO:
        if (command.v !== EMBED_VERSION) {
          post({ type: EMBED_OUT.ERROR, v: EMBED_VERSION, code: 'unsupported-version' });
          return;
        }
        if (isReady) postReady();
        return;
      case EMBED_IN.PLAY:
        void run(handlers.play);
        return;
      case EMBED_IN.PAUSE:
        void run(handlers.pause);
        return;
      case EMBED_IN.STOP:
        void run(handlers.stop);
        return;
      case EMBED_IN.VOLUME:
        void run(handlers.setVolume && (() => handlers.setVolume?.(command.volume)));
        return;
    }
  };

  host.addEventListener('message', onMessage as EventListener);

  return {
    ready() {
      isReady = true;
      lastPlaying = Boolean(handlers.isPlaying());
      postReady();
    },
    playState(playing) {
      if (playing === lastPlaying) return;
      lastPlaying = playing;
      post({ type: EMBED_OUT.PLAY_STATE, v: EMBED_VERSION, playing });
    },
    error(code) {
      post({ type: EMBED_OUT.ERROR, v: EMBED_VERSION, code });
    },
    height(height) {
      const rounded = Math.ceil(height);
      if (!Number.isFinite(rounded) || rounded === lastHeight) return;
      lastHeight = rounded;
      post({ type: EMBED_OUT.HEIGHT, v: EMBED_VERSION, height: rounded });
    },
    dispose() {
      host.removeEventListener('message', onMessage as EventListener);
    },
  };
}
