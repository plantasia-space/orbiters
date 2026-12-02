/**
 * @file src/input/midi/replaceScopedMappings.ts
 * @description The load-saved-mappings workflow: copy one slice's bindings over another's, then
 * clear what the copy left behind. A workflow built on the slice source's save helpers, kept apart
 * from the module that answers "where does a slice come from".
 */
import { clearMidiBinding, saveMidiBinding } from './midiSliceSource';

/**
 * Replace one slice's MIDI mappings with another slice's of the SAME scope (the
 * load-saved-mappings dialog: orbiter → orbiter parameter bindings, collection → collection
 * shell bindings). Copy-first-then-clear so a mid-flight failure never leaves the target
 * empty: every source binding is written before any leftover target binding is cleared. Runs
 * sequentially because legacy-scope PUTs are read-modify-writes of the same user-settings
 * document — parallel writes could clobber each other. (Collection-scope writes are atomic
 * per parameter server-side, but the sequential shape keeps one code path and a determinate
 * progress bar.)
 */
export interface ReplaceMappingsArgs {
  /** The slice scope ('orbiter' | 'collection'). */
  scope: string;
  /** parameterId → binding, from the source slice. */
  sourceBindings: Record<string, unknown> | null | undefined;
  /** The entity being overwritten (the current one). */
  targetEntityId: string;
  /** parameterIds the target currently has, to clear leftovers. */
  targetParamIds?: string[];
  /** Called after each step (and once up front with done=0), for a determinate loading bar. */
  onProgress?: (done: number, total: number) => void;
}

export async function replaceScopedMappings({ scope, sourceBindings, targetEntityId, targetParamIds = [], onProgress }: ReplaceMappingsArgs): Promise<void> {
  if (!scope || !targetEntityId) {
    throw new Error('replaceScopedMappings requires a scope and a targetEntityId.');
  }
  const source = sourceBindings && typeof sourceBindings === 'object' ? sourceBindings : {};
  const srcParamIds = Object.keys(source);

  // Leftovers = target params the source won't overwrite (cleared after the copy phase).
  const srcSet = new Set(srcParamIds);
  const leftovers = targetParamIds.filter((parameterId) => !srcSet.has(parameterId));

  const total = srcParamIds.length + leftovers.length;
  let done = 0;
  const report = typeof onProgress === 'function' ? onProgress : () => {};
  report(0, total);
  const step = () => report((done += 1), total);

  // Copy phase — write every source binding into the target first.
  for (const parameterId of srcParamIds) {
    await saveMidiBinding({ scope, entityId: targetEntityId, parameterId, binding: source[parameterId] });
    step();
  }

  // Clear phase — remove only the target's leftovers that the source didn't overwrite.
  for (const parameterId of leftovers) {
    await clearMidiBinding({ scope, entityId: targetEntityId, parameterId });
    step();
  }
}
