/**
 * @file src/voice/voiceDom.ts
 * @description Resolve voice-scoped DOM within the active voice's root subtree.
 *
 * Single-orbiter registers its voice with `rootEl = document`, so `byId('waveform')` is exactly
 * `document.getElementById('waveform')` — byte-identical to today. Multi-orbiter (A3) gives each voice
 * its own root element, so the same fixed ids (`placeholder_N`, `waveform`, `loop-*`, `canvas3D`)
 * stay stable WITHIN a subtree and uniqueness comes from the root, not from renaming the ids.
 */
import { voiceRegistry } from './VoiceRegistry';

/** The active voice's DOM root, or `document` when no voice/root is set (single-orbiter default). */
export function activeRoot() {
  const root = voiceRegistry.getActive()?.rootEl;
  if (root) return root;
  return typeof document !== 'undefined' ? document : null;
}

/**
 * `getElementById` scoped to a voice root. When the root is the `document` (single-orbiter) it calls
 * `getElementById` directly; when it is an element subtree (multi-orbiter) it falls back to a scoped
 * `querySelector('#id')` so the lookup stays inside that voice's subtree.
 * @param [root] defaults to the active voice's root.
 */
export function byId(id: string, root: Document | Element | null = activeRoot()): Element | null {
  if (!root || !id) return null;
  if (typeof (root as Document).getElementById === 'function') return (root as Document).getElementById(id);
  return root.querySelector(`#${CSS.escape(id)}`);
}
