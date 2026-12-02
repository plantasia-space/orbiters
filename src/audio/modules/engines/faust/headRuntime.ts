/**
 * What a compiled head program and the worklet runtime agree on: the lanes' control names, a tap's
 * packed number, the transport's and the LFO bank's tagged controls, a kit's pad lanes, a soundfile's layout, the
 * `pow` import, and how the note modules hand their lanes to the instrument (`frontProcessor.ts`).
 *
 * Raise it when one of those changes in a way an older program cannot play under: every program
 * compiled before then plays as if its release had none, until its Orbiter is released again.
 * `tests/audio/notes/headRuntime.test.ts` keeps a fingerprint of the contract beside this number and
 * fails when one moves without the other.
 *
 * The release step never imports this: it reads it from the recipes file this build publishes
 * (`scripts/faust-build.mjs`), so the number a program is stamped with is the one its sources ran under.
 */
export const HEAD_RUNTIME_VERSION = 3;
