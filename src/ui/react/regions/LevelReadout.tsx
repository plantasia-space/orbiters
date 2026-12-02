/**
 * @file src/ui/react/regions/LevelReadout.tsx
 * @description The dB readout of a level fader — one component for the gain rail's output and every
 * column of the mixer, so they are the same control: drag it, or press it for the shared numeric keypad
 * (a value, and optionally a time to ramp there over).
 *
 * The rail's level is a routed parameter, so its keypad goes through the binding's own ramp
 * (`useParamKeypad`). A mixer level is a rack value, not a routed parameter: `useLevelKeypad` opens the
 * same keypad and ramps it here, each step a live write and the last one the commit (one undo step).
 */
import { useCallback, useEffect, useRef } from 'react';
import { Param } from 'plantasia.space-design/react/arrow';
import type { ComponentProps } from 'react';
import { useNumericKeyboard } from '../numeric-keyboard/NumericKeyboardProvider';

/**
 * The readout, as the rail draws it: the floor of the range reads as off, one decimal. A locked level
 * shows its padlock on the fader above it only: a second one here said the same thing and sat on the digits.
 */
export function LevelReadout(props: ComponentProps<typeof Param>) {
  return <Param className="orbiters-gain-rail__value" precision={1} showInfinityAtMin showLockIcon={false} {...props} />;
}

/**
 * The keypad for a level that is not a routed parameter: the same shared keypad, a value and a ramp time,
 * stepped here. A hand on the fader (a drag, a key, a MIDI sweep) or another keypad entry takes over a
 * ramp that is running; a ramp whose fader goes away (the overlay closed) lands where it was going.
 */
export function useLevelKeypad({ title, min, max, step, defaultValue, value, onLive, onCommit }: {
  title: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  value: number;
  onLive(value: number): void;
  onCommit(value: number): void;
}): { open: () => void; stop: () => void } {
  const keypad = useNumericKeyboard();
  const frame = useRef(0);
  // The ramp in flight: where it is going, and the values it has written (the fader reads them back).
  const ramp = useRef<{ target: number; written: number[] } | null>(null);
  // The latest values, read when the keypad is confirmed rather than closed over at open.
  const latest = useRef({ value, onLive, onCommit });
  latest.current = { value, onLive, onCommit };
  const mounted = useRef(true);
  const stop = useCallback(() => {
    cancelAnimationFrame(frame.current);
    ramp.current = null;
  }, []);
  // A value this ramp didn't write is somebody else's hand: it takes over.
  useEffect(() => {
    const running = ramp.current;
    if (running && !running.written.some((written) => Math.abs(written - value) < 1e-6)) stop();
  }, [value, stop]);
  // The fader goes (the overlay closed): land the ramp where it was going, so nothing is left halfway
  // and the rack gets its commit.
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => () => {
    const running = ramp.current;
    stop();
    if (running) {
      latest.current.onLive(running.target);
      latest.current.onCommit(running.target);
    }
  }, [stop]);

  const open = useCallback(() => {
    stop();
    keypad.open({
      title,
      value: latest.current.value,
      min,
      max,
      step,
      defaultValue,
      interpolate: true,
      onSubmit: ({ targetValue: typed, interpolationDuration }) => {
        // A value typed past the range lands on its end, as the rail's does.
        const targetValue = Math.min(max, Math.max(min, typed));
        const from = latest.current.value;
        // No ramp from a fader that has gone (the keypad outlived the overlay): land it.
        if (!mounted.current || !(interpolationDuration > 0) || from === targetValue) {
          latest.current.onLive(targetValue);
          latest.current.onCommit(targetValue);
          return;
        }
        const start = performance.now();
        ramp.current = { target: targetValue, written: [] };
        const tick = (now: number) => {
          const running = ramp.current;
          if (!running) return;
          const progress = Math.min(1, (now - start) / interpolationDuration);
          if (progress < 1) {
            const next = from + (targetValue - from) * progress;
            // The last few writes: the fader may render one behind the newest.
            running.written = [...running.written.slice(-3), next];
            latest.current.onLive(next);
            frame.current = requestAnimationFrame(tick);
          } else {
            ramp.current = null;
            latest.current.onLive(targetValue);
            latest.current.onCommit(targetValue);
          }
        };
        frame.current = requestAnimationFrame(tick);
      },
    });
  }, [keypad, stop, title, min, max, step, defaultValue]);
  return { open, stop };
}
