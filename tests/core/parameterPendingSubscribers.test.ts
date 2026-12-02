// @vitest-environment node
/**
 * Subscribing to a parameter that does not exist yet.
 *
 * A voice registers its managers the instant it is dealt and hydrates its parameters from track
 * data one await later, so anything that binds at registration time — a shared session's
 * publisher, a control that mounted early — lands inside that window. Subscribing used to INVENT
 * the parameter there, as `[0, 1]` at raw 0. That is not a placeholder: it is a live value on a
 * range nobody declared, and a gain stage caught in it read as normalized 0 — the bottom of the
 * fader — which a shared session then published as this deck's mix.
 *
 * Registration is the only place a range is known, so a subscription taken out before it waits,
 * and joins the parameter the instant it is registered.
 */
import { describe, it, expect } from 'vitest';
import { ParameterManager, type ParameterController } from '../../src/core/ParameterManager';

const GAIN_MIN_DB = -60;
const GAIN_MAX_DB = 6;

/** Register a gain stage the way a hydrated voice does: unity on the shared dB axis. */
function registerGainStage(pm: ParameterManager, name: string, db = 0): void {
  pm.addParameter(name, db, GAIN_MIN_DB, GAIN_MAX_DB, true, 'linear', (v) => v, (v) => v);
}

describe('subscribing before registration', () => {
  it('does not invent the parameter', () => {
    const pm = new ParameterManager();
    pm.subscribe({ onParameterChanged() {} }, 'premix-deck-i', 2, null);

    expect(pm.getParameter('premix-deck-i')).toBe(null);
    // The read a shared session publishes from. Absent, not zero — zero is a real level, and
    // denormalized onto the dB axis it is a muted deck.
    expect(pm.getNormalizedValue('premix-deck-i')).toBe(null);
    expect(pm.getRawValue('premix-deck-i')).toBe(null);
  });

  it('attaches at registration, and its first notification is the real value', () => {
    const pm = new ParameterManager();
    const seen: [string, number][] = [];
    pm.subscribe({ onParameterChanged(name, value) { seen.push([name, value]); } }, 'premix-deck-i', 2, null);
    expect(seen).toEqual([]);

    registerGainStage(pm, 'premix-deck-i', -3);

    expect(seen).toEqual([['premix-deck-i', -3]]);
    expect(pm.getNormalizedValue('premix-deck-i')).toBeCloseTo(57 / 66, 6);
  });

  it('marks that notification as a REPLAY, exactly once', () => {
    // `reason: 'subscribe'` is how a listener tells a replay from somebody's edit — the room
    // publisher and the tempo bridge both drop it on that test. Arriving as anything else, a
    // booting deck's registration reads as a fader move and gets broadcast to the whole room.
    const pm = new ParameterManager();
    const reasons: (string | undefined)[] = [];
    pm.subscribe(
      { onParameterChanged(_name, _value, _dim, metadata) { reasons.push(metadata?.reason); } },
      'premix-deck-i', 2, null,
    );

    registerGainStage(pm, 'premix-deck-i', -3);

    expect(reasons).toEqual(['subscribe']);
  });

  it('replays the range and the scale too, not only the value', () => {
    const pm = new ParameterManager();
    const ranges: number[][] = []; const scales: string[] = [];
    pm.subscribe({
      onParameterChanged() {},
      onRangeChanged(_name, min, max) { ranges.push([min, max]); },
      onScaleChanged(_name, scale) { scales.push(scale); },
    }, 'x-lfo-hz', 2, null);

    pm.addMultidimensionalParameter('x-lfo-hz', ['EW::I'], 0.01, 0.001, 21, {
      isBidirectional: true,
      scale: 'logarithmic',
    });

    expect(ranges).toEqual([[0.001, 21]]);
    expect(scales).toEqual(['logarithmic']);
  });

  it('gives a subscription that did NOT have to wait the same replay', () => {
    // One operation, one contract. A controller that happens to mount a tick after registration
    // must not silently miss its range and size itself on defaults.
    const pm = new ParameterManager();
    const ranges: number[][] = []; const scales: string[] = []; const values: number[] = [];
    registerGainStage(pm, 'premix-deck-i', -3);

    pm.subscribe({
      onParameterChanged(_name, value) { values.push(value); },
      onRangeChanged(_name, min, max) { ranges.push([min, max]); },
      onScaleChanged(_name, scale) { scales.push(scale); },
    }, 'premix-deck-i', 2, null);

    expect(ranges).toEqual([[GAIN_MIN_DB, GAIN_MAX_DB]]);
    expect(scales).toEqual(['linear']);
    expect(values).toEqual([-3]);
  });

  it('keeps a park it could not attach, rather than dropping it silently', () => {
    // Clearing the park before knowing there is something to attach to would discard every waiting
    // subscription permanently: it would neither attach nor error.
    const pm = new ParameterManager();
    const seen: number[] = [];
    pm.subscribe({ onParameterChanged(_name, value) { seen.push(value); } }, 'premix-deck-i', 2, null);

    pm.attachPendingSubscribers('premix-deck-i'); // nothing registered under that name yet
    registerGainStage(pm, 'premix-deck-i', -3);

    expect(seen).toEqual([-3]);
  });

  it('replays a multidimensional registration by its active dimension', () => {
    // The registration paths broadcast nothing per dimension, so without the replay a knob that
    // mounted before its axis was registered would render 0 for the whole session.
    const pm = new ParameterManager();
    const seen: number[] = [];
    pm.subscribe({ onParameterChanged(_name, value) { seen.push(value); } }, 'x-lfo-hz', 2, null);

    pm.addMultidimensionalParameter('x-lfo-hz', ['EW::I'], 0.01, 0.001, 21, {
      isBidirectional: true,
      scale: 'logarithmic',
    });

    expect(seen).toEqual([0.01]);
  });

  it('keeps taking later writes, exactly as a subscription made after registration would', () => {
    const pm = new ParameterManager();
    const seen: number[] = [];
    const controller: ParameterController = { onParameterChanged(_name, value) { seen.push(value); } };
    pm.subscribe(controller, 'premix-deck-i', 2, null);
    registerGainStage(pm, 'premix-deck-i');

    pm.setRawValue('premix-deck-i', -12, null, 1);

    expect(seen.at(-1)).toBe(-12);
  });

  it('attaches to a multidimensional registration too', () => {
    const pm = new ParameterManager();
    const controller: ParameterController = { onParameterChanged() {} };
    pm.subscribe(controller, 'x-lfo-hz', 2, null);

    pm.addMultidimensionalParameter('x-lfo-hz', ['EW::I'], 0.01, 0.001, 21, {
      isBidirectional: true,
      scale: 'logarithmic',
    });

    const subscribers = pm.getParameter('x-lfo-hz')!.subscribers;
    expect(subscribers.some((sub) => sub.controller === controller)).toBe(true);
  });

  it('forgets a subscription unsubscribed while it was still waiting', () => {
    const pm = new ParameterManager();
    const seen: number[] = [];
    const controller: ParameterController = { onParameterChanged(_name, value) { seen.push(value); } };
    pm.subscribe(controller, 'premix-deck-i', 2, null);
    // A deck torn down mid-boot: the registration that follows must not resurrect a dead voice's
    // publisher.
    pm.unsubscribe(controller, 'premix-deck-i');

    registerGainStage(pm, 'premix-deck-i', -3);

    expect(seen).toEqual([]);
    expect(pm.getParameter('premix-deck-i')!.subscribers).toEqual([]);
  });
});
