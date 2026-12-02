/**
 * @file src/ui/react/studio/shell/studioSteps.ts
 * @description The three Studio steps, in header order. Sound and Visuals edit on the stage
 * with the bottom dock under it; Release replaces the stage with a full-page layout. The audio and
 * world a preview opens with are picked from the header (PreviewMenu.tsx), on every step.
 */

export type StudioStepId = 'instrument' | 'visual' | 'release';

export interface StudioStep {
  id: StudioStepId;
  label: string;
  /** What the step is for (its tooltip in the header); none = no tooltip. */
  note?: string;
  stage: boolean;
}

export const STUDIO_STEPS: ReadonlyArray<StudioStep> = Object.freeze([
  { id: 'instrument', label: 'Sound', note: 'Modules and axes', stage: true },
  { id: 'visual', label: 'Visuals', stage: true },
  { id: 'release', label: 'Release', note: 'Cover, name and sharing', stage: false },
]);

export const DEFAULT_STEP: StudioStepId = 'instrument';

export const STEP_IDS: ReadonlyArray<StudioStepId> = Object.freeze(STUDIO_STEPS.map((s) => s.id));

export function isStudioStep(id: string): id is StudioStepId {
  return (STEP_IDS as ReadonlyArray<string>).includes(id);
}

/** True for the steps that show the stage and the bottom dock. */
export function stepHasStage(id: string): boolean {
  return STUDIO_STEPS.find((s) => s.id === id)?.stage === true;
}
