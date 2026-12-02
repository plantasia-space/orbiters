/**
 * A framed Orbiter's side of the embed contract (`./contract.ts`): the framing page may play, pause
 * and stop it, and hears when it is ready, when it plays or stops, and why it could not load.
 * Nothing here signs in: a framed Orbiter plays what is public or unlisted, as anyone would.
 */
import { openEmbedFrame, type EmbedErrorCode, type EmbedFrame } from './contract';
import { getAudioContext } from '../audio/audioContextBoot';
import { unlockAudio } from '../audio/nativeAudio';

/** The voice's transport, as `TransportControl` fronts it. */
export interface EmbedTransport {
  play(): Promise<unknown>;
  pause(): Promise<unknown>;
  stop(): Promise<unknown>;
  isPlaying(): boolean;
}

/** How a voice's boot settled (its `whenReady`). */
export type EmbedBootResult = { ok?: boolean; audioReady?: boolean; fallback?: boolean; error?: unknown } | null | undefined;

const TRANSPORT_STATE_CHANGE_EVENT = 'orbiters:transport-state-change';
// A browser that will not start sound without a gesture leaves `resume()` pending rather than
// failing it. Waiting this long tells "blocked" from "slow".
const UNLOCK_WAIT_MS = 500;

/** The public word for a failed boot. Only "not found" and "private" are told apart; the rest is a failed load. */
export function embedErrorCode(error: unknown): EmbedErrorCode {
  const failure = error as { message?: unknown; unavailable?: { reason?: unknown } | null } | null;
  if (!String(failure?.message ?? '').endsWith('-not-found')) return 'load-failed';
  return failure?.unavailable?.reason === 'privacy' ? 'not-public' : 'not-found';
}

async function soundAllowed(): Promise<boolean> {
  const context = getAudioContext();
  if (!context) return false;
  if (context.state !== 'running') {
    await Promise.race([
      unlockAudio(context).catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, UNLOCK_WAIT_MS)),
    ]);
  }
  return context.state === 'running';
}

/** Speak the contract for one framed Orbiter. Returns the teardown. */
export function openOrbiterEmbed({ transport, eventBus, whenReady, frameOptions }: {
  transport: EmbedTransport;
  eventBus: EventTarget;
  whenReady: Promise<EmbedBootResult>;
  frameOptions?: Parameters<typeof openEmbedFrame>[1];
}): () => void {
  let ready = false;
  let closed = false;
  const frame: EmbedFrame = openEmbedFrame({
    kind: 'orbiter',
    isPlaying: () => transport.isPlaying(),
    // Before it is ready there is nothing to play; the framing page waits for `ready`.
    play: async () => {
      if (!ready) return;
      if (!(await soundAllowed())) {
        frame.error('audio-blocked');
        return;
      }
      await transport.play();
    },
    pause: () => transport.pause(),
    stop: () => transport.stop(),
  }, frameOptions);

  const onTransportState = (event: Event) => {
    if (ready) frame.playState((event as CustomEvent<{ state?: string }>).detail?.state === 'playing');
  };
  eventBus.addEventListener(TRANSPORT_STATE_CHANGE_EVENT, onTransportState);

  // Ready means it can play: up, with sound, and the item itself (never a stand-in for it).
  void whenReady.then((result) => {
    if (closed) return;
    if (result?.ok && result.audioReady !== false && !result.fallback) {
      ready = true;
      frame.ready();
    } else {
      frame.error(embedErrorCode(result?.error));
    }
  });

  return () => {
    closed = true;
    eventBus.removeEventListener(TRANSPORT_STATE_CHANGE_EVENT, onTransportState);
    frame.dispose();
  };
}
