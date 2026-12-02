/**
 * LEGACY: remove once the docs' "Try it" frame speaks the embed contract (`../contract.ts`).
 *
 * Until then the docs still send `ps-module-embed:stop` and size the frame from
 * `ps-module-embed:height`, so the module embed keeps both words beside the contract's own.
 */
const LEGACY_HEIGHT = 'ps-module-embed:height';
const LEGACY_STOP = 'ps-module-embed:stop';

type Target = Pick<Window, 'postMessage'>;
type MessageSource = Pick<Window, 'addEventListener' | 'removeEventListener'>;

/** Hear the legacy stop from `parent` and send it the legacy height. */
export function openLegacyDocsMessages(onStop: () => void, { parent, host }: { parent: Target; host: MessageSource }) {
  const onMessage = (event: MessageEvent) => {
    if (event.source === parent && (event.data as { type?: unknown } | null)?.type === LEGACY_STOP) onStop();
  };
  host.addEventListener('message', onMessage as EventListener);
  let last = -1;
  return {
    height(height: number) {
      const rounded = Math.ceil(height);
      if (!Number.isFinite(rounded) || rounded === last) return;
      last = rounded;
      parent.postMessage({ type: LEGACY_HEIGHT, height: rounded }, '*');
    },
    dispose() {
      host.removeEventListener('message', onMessage as EventListener);
    },
  };
}
