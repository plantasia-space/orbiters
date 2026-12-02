/**
 * The multi view's load: the stored readings of the Orbiters on the stages, added up. Each reading is
 * the one its release kept (the Studio's meter at release), so this is a guide worked out from those,
 * not a live reading of this device. Words come from the same steps as the Studio's meter.
 */
import { loadStep, type LoadStep } from '../audio/modules/loadSteps';
import { SLOT_LABELS } from './stageGeometry';

export interface LoadReading {
  total: number;
  step: LoadStep;
}

/** What a stage holds, as far as its load goes: the card's name, and the reading of what plays there.
 *  `load` null: released before readings were kept, or a swapped-in Orbiter this view has no card for. */
export interface StageLoad {
  title: string | null;
  load: LoadReading | null;
}

export interface StagesLoad extends LoadReading {
  /** Each filled stage, in stage order. `load` null: no reading for what plays there (see `StageLoad`). */
  stages: (StageLoad & { letter: string })[];
  /** How many of them have no reading, so are not in the total. */
  unmeasured: number;
}

interface EntryLike {
  title?: string | null;
  entityType?: string | null;
  orbiterId?: string | null;
  load?: LoadReading | null;
}

/**
 * A stage's load. A card dropped on a playing stage swaps only its own part, so after an Orbiter swap
 * the stage keeps its card while another Orbiter plays: the reading is that Orbiter's, looked up among
 * the collection's Orbiter cards. One that is not among them has no reading here.
 */
export function stageLoadFor(
  entry: EntryLike | null | undefined,
  swappedOrbiterId: string | null | undefined,
  entries: readonly EntryLike[],
): StageLoad | null {
  if (!entry) return null;
  const title = entry.title ?? null;
  if (!swappedOrbiterId) return { title, load: entry.load ?? null };
  const orbiter = entries.find((candidate) => candidate.entityType === 'orbiter' && candidate.orbiterId === swappedOrbiterId);
  return { title, load: orbiter?.load ?? null };
}

/** The first `count` stages added up. Null when none of them has a reading: an empty flask would say "Light". */
export function stagesLoad(stages: readonly (StageLoad | null | undefined)[] | undefined, count: number): StagesLoad | null {
  const filled: StagesLoad['stages'] = [];
  let total = 0;
  let measured = 0;
  (stages ?? []).slice(0, count).forEach((stage, index) => {
    if (!stage) return;
    filled.push({ letter: String(SLOT_LABELS[index] ?? index + 1), title: stage.title, load: stage.load });
    if (stage.load) {
      total += stage.load.total;
      measured += 1;
    }
  });
  return measured === 0 ? null : { total, step: loadStep(total), stages: filled, unmeasured: filled.length - measured };
}

/**
 * The headline: halfway between the sound (what the stages' Orbiters weigh) and the visuals (measured
 * live). Neither one alone is how the stages play: one is a guess from a table, the other a reading of
 * the drawing only. With one of them, that one.
 */
export function loadHeadline(sound: LoadReading | null, visuals: LoadReading | null): LoadReading | null {
  if (!sound || !visuals) {
    const only = sound ?? visuals;
    return only && { total: only.total, step: only.step };
  }
  const total = (sound.total + visuals.total) / 2;
  return { total, step: loadStep(total) };
}
