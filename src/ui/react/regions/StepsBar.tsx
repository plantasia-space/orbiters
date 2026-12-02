/**
 * @file src/ui/react/regions/StepsBar.tsx
 * @description Ephemeris's playing parameters under its lanes (the design's surface-bar
 * pattern): Rate as a drop-up of every rate laid out by feel (straight · dotted · triplet),
 * Direction as its four glyphs (a drop-up on a phone), Gate, Swing and Octave as 36 px module
 * knobs over their numbers, and Keys transpose as an On / Off word.
 *
 * Rate's drop-up also lists the other dimensions it can step on (`RateClock`): clocked, the closed
 * button reads the source in the clock's colour, `III · Kick+Open`.
 *
 * Every control keeps a fixed width, the widest value it can show, so a value going from one digit
 * to three never moves its neighbours.
 */
import * as React from 'react';
import { ChevronUp } from 'lucide-react';
import { Knob, Param } from 'plantasia.space-design/react/arrow';
import { Button, Popover, PopoverContent, PopoverTrigger } from 'plantasia.space-design/react';
import { Icon } from 'plantasia.space-design/icons';
import { MODULE_ACCENT, moduleFg } from 'plantasia.space-design/react/module-components';

import { DIRECTIONS } from '../../../audio/modules/midi-effects/stepSequencer/v1/steps';
import { type ClockSource } from '../../../audio/notes/clock';
import { RateMenu } from './RateClock';

type Values = Record<string, number | string>;
type Write = (changes: Values, commit: boolean) => void;
type KeyIn = (key: string, title: string, min: number, max: number, value: number) => (() => void) | undefined;
/** What a parameter does, for the control tooltips. */
type Hint = (key: string) => string | undefined;

const DIRECTION_WORDS: Readonly<Record<string, string>> = { forward: 'Forward', backward: 'Backward', pingpong: 'Ping-pong', random: 'Random' };
/** The panel's direction glyphs, from the shared icon set. */
const directionIcon = (direction: string) => `module-${direction}`;

/** The module panel's knob colours: accent fill, track, disc, pointer, marks, rim. */
const KNOB_COLORS = `${MODULE_ACCENT};${moduleFg(22)};${moduleFg(8)};${MODULE_ACCENT};${moduleFg(25)};${moduleFg(60)}`;

const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))}`;

/** The widest value a control can show, px: its number never pushes its neighbours. */
function fixedWidth(min: number, max: number, step: number, format: (v: number) => string): number {
  const k = Math.min(64, Math.round((max - min) / (step || 1)));
  let n = 0;
  for (let i = 0; i <= k; i++) n = Math.max(n, format(min + ((max - min) * i) / (k || 1)).length);
  return Math.max(48, Math.ceil(n * 8.4 + 10));
}

/** A caption under a control, with an optional bold word after it ("Direction Forward"). */
function Caption({ label, sub }: { label: string; sub?: string }) {
  return (
    <span className="orbiters-react-ui__steps-caption">
      {label}
      {sub && <b>{sub}</b>}
    </span>
  );
}

const NO_HINT: Hint = () => undefined;

const NO_SOURCES: readonly ClockSource[] = Object.freeze([]);

export function StepsBar({ values, write, keyIn, hint = NO_HINT, phone, sources = NO_SOURCES }: { values: Values; write: Write; keyIn: KeyIn; hint?: Hint; phone: boolean; sources?: readonly ClockSource[] }) {
  const rate = Math.round(Number(values.rate));
  const direction = String(values.direction ?? 'forward');
  const keysOn = values.keyTranspose !== 'off';
  const [dirOpen, setDirOpen] = React.useState(false);
  const pickDirection = (next: string) => {
    write({ direction: next }, true);
    setDirOpen(false);
  };

  const knob = (key: string, label: string, min: number, max: number, format: (v: number) => string, o: { dflt: number; origin?: 'start' | 'center'; steps?: boolean; marks?: number[] }) => {
    const value = Number(values[key]);
    return (
      <span key={key} className="orbiters-react-ui__steps-control">
        <Knob
          value={value} defaultValue={o.dflt} min={min} max={max} step={1} precision={0} format={format}
          origin={o.origin ?? 'start'} steps={o.steps} marks={o.marks ?? null} colors={KNOB_COLORS} rose={false}
          aria-label={label} data-hint={hint(key)} className="size-9"
          onValueChange={(v) => write({ [key]: Math.round(v) }, false)} onValueCommit={(v) => write({ [key]: Math.round(v) }, true)}
        />
        <span className="orbiters-react-ui__steps-param" style={{ width: fixedWidth(min, max, 1, format) }}>
          <Param variant="ghost" aria-label={label} data-hint={hint(key)} value={value} min={min} max={max} step={1} precision={0} format={format} commitIfUnchanged
            onRequestEdit={keyIn(key, label, min, max, value)}
            onValueChange={(v) => write({ [key]: Math.round(v) }, false)} onValueCommit={(v) => write({ [key]: Math.round(v) }, true)} />
          <Caption label={label} />
        </span>
      </span>
    );
  };

  return (
    <>
      <span className="orbiters-react-ui__steps-param" style={{ minWidth: 72 }}>
        <RateMenu rate={rate} clock={values.clock} sources={sources} onPick={(changes) => write(changes, true)} hint={hint('rate')} hits="each hit plays the next step" />
        <Caption label="Rate" />
      </span>

      {phone ? (
        <span className="orbiters-react-ui__steps-param" style={{ width: 136 }}>
          <Popover open={dirOpen} onOpenChange={setDirOpen}>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="sm" className="orbiters-react-ui__steps-drop" data-hint={hint('direction')} aria-expanded={dirOpen}>
                <Icon name={directionIcon(direction)} style={{ width: 20, height: 14 }} />
                <span className="orbiters-react-ui__steps-dir-name">{DIRECTION_WORDS[direction] ?? 'Forward'}</span>
                <ChevronUp size={10} strokeWidth={1.2} />
              </Button>
            </PopoverTrigger>
            <PopoverContent side="top" align="start" className="orbiters-react-ui__steps-pop" style={{ width: 'auto', minWidth: 180 }}>
              <div className="orbiters-react-ui__steps-dirs-menu">
                {DIRECTIONS.map((d) => (
                  <Button key={d} variant="ghost" size="sm" className="orbiters-react-ui__steps-dir-row" aria-pressed={d === direction} onClick={() => pickDirection(d)}>
                    <Icon name={directionIcon(d)} style={{ width: 20, height: 14 }} />
                    <span>{DIRECTION_WORDS[d]}</span>
                  </Button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
          <Caption label="Direction" />
        </span>
      ) : (
        <span className="orbiters-react-ui__steps-param" data-align="start" style={{ width: 128 }}>
          <span className="orbiters-react-ui__steps-dirs">
            {DIRECTIONS.map((d) => (
              <Button key={d} variant="ghost" size="sm" className="orbiters-react-ui__steps-dir" data-hint={[DIRECTION_WORDS[d], hint('direction')].filter(Boolean).join(' · ')} aria-label={DIRECTION_WORDS[d]} aria-pressed={d === direction} onClick={() => pickDirection(d)}>
                <Icon name={directionIcon(d)} style={{ width: 20, height: 14 }} />
              </Button>
            ))}
          </span>
          <Caption label="Direction" sub={DIRECTION_WORDS[direction] ?? 'Forward'} />
        </span>
      )}

      {knob('gate', 'Gate', 10, 200, (v) => `${Math.round(v)} %`, { dflt: 100, marks: [100] })}
      {knob('swing', 'Swing', 0, 100, (v) => `${Math.round(v)} %`, { dflt: 0 })}
      {knob('octaveShift', 'Octave', -3, 3, (v) => `${signed(v)} oct`, { dflt: 0, origin: 'center', steps: true })}

      <span className="orbiters-react-ui__steps-param" style={{ width: 80 }}>
        <Button variant="ghost" size="sm" className="orbiters-react-ui__steps-keys" data-hint={hint('keyTranspose')} aria-pressed={keysOn} onClick={() => write({ keyTranspose: keysOn ? 'off' : 'on' }, true)}>
          {keysOn ? 'On' : 'Off'}
        </Button>
        <Caption label="Keys transpose" />
      </span>
    </>
  );
}
