/**
 * The load meter's steps and its "too heavy" line: what a load reads as. Apart from the weights
 * (`moduleLoad.ts`) so a card, which only shows a release's kept reading, does not load the module catalog.
 */
/** The steps, from the load at which each begins. The last is the line a phone starts to struggle at. */
export const LOAD_STEPS = Object.freeze([
  { id: 'light', from: 0 },
  { id: 'medium', from: 30 },
  { id: 'heavy', from: 65 },
  { id: 'tooHeavy', from: 100 },
] as const);

export type LoadStep = (typeof LOAD_STEPS)[number]['id'];

/** The load at which "too heavy" begins: a fill of one. */
export const LOAD_FULL = 100;

export function loadStep(total: number): LoadStep {
  let step: LoadStep = 'light';
  for (const entry of LOAD_STEPS) if (total >= entry.from) step = entry.id;
  return step;
}
