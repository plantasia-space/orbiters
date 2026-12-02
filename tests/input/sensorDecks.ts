/**
 * Test decks for the device-sensor switches: a real ParameterManager per deck, made on first ask,
 * with the `x/y/z-sensor-enable` switches registered per dimension the way edit mode registers them.
 * The switch store reads and writes the deck's switch there, so every sensor test needs one.
 *
 * The write gate stands in for the room's: a press passes when `canEdit` says this deck is the
 * player's, and a peer's press or a snapshot (written under the room's remote latch in the app)
 * always passes.
 */
import { ParameterManager, type ParameterSource } from '../../src/core/ParameterManager';
import { SENSOR_ENABLE_PARAMS } from '../../src/input/enableParams';

export const SENSOR_TEST_DIMS: readonly string[] = ['dim-1', 'dim-2'];

type CanEdit = (voiceId: string) => boolean;

export function makeSensorDecks({ dims = SENSOR_TEST_DIMS }: { dims?: readonly string[] } = {}) {
  const decks = new Map<string, ParameterManager>();
  let canEdit: CanEdit = () => true;
  /** Every press this client made, as the room would publish it: [deck, axis, on]. */
  const presses: [string, string, boolean][] = [];
  const params = (voiceId: string): ParameterManager => {
    let pm = decks.get(voiceId);
    if (!pm) {
      pm = new ParameterManager();
      for (const name of SENSOR_ENABLE_PARAMS) {
        pm.addMultidimensionalParameter(name, [...dims], 0, 0, 1, { isBidirectional: true, step: 1 });
      }
      /** The kind a write's source names, if it names one. */
      const kindOf = (source: ParameterSource) => (source as { kind?: string } | null)?.kind;
      pm.setWriteGate((_name: string, source: ParameterSource) => kindOf(source) === 'sensor-remote' || canEdit(voiceId));
      // The room publishes a press and nothing else: a peer's write and a snapshot are its own.
      const recorder = {
        onParameterChanged(name: string, value: number, _dim?: string | null, meta?: { sourceController?: ParameterSource }) {
          if (kindOf(meta?.sourceController ?? null) === 'sensor-press') presses.push([voiceId, name.slice(0, 1), value >= 0.5]);
        },
      };
      for (const name of SENSOR_ENABLE_PARAMS) {
        for (const dim of dims) pm.subscribe(recorder, name, Infinity, dim);
      }
      decks.set(voiceId, pm);
    }
    return pm;
  };
  return {
    params,
    /** Who may press, per deck (the room's grants). */
    setCanEdit(next: CanEdit) {
      canEdit = next;
    },
    presses,
    /** The raw switch value on a deck's dimension (0 or 1). */
    value(voiceId: string, axis: string, dimensionId: string) {
      return params(voiceId).getDimensionValue(`${axis}-sensor-enable`, dimensionId);
    },
  };
}
