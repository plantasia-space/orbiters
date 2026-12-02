/**
 * @file src/ui/react/regions/RateClock.tsx
 * @description A Rate's list, the same on every surface and in the module panel's Rate menu: the note
 * values laid out by feel (straight · dotted · triplet), then the section "From another dimension", one
 * row per dimension that can lead, its lanes as the grid's own flat buttons (lit in the module accent, as
 * a picked note value), or one "Every note" for a source that leads with all its notes. Tap a lane to
 * clock on it, more to add them; tapping the last one lit off goes back to the note value. While it
 * follows, two ways: Step on hits (each hit plays its next note; picking a note value clears the clock)
 * or Play on hits (its own note value, each step only where a hit lands inside it; the note value stays
 * picked, and picking another keeps the clock).
 */
import * as React from 'react';
import { ChevronUp } from 'lucide-react';
import { Button, Popover, PopoverContent, PopoverTrigger } from 'plantasia.space-design/react';

import { clockInMode, clockWords, formatClock, parseClock, toggleClockLane, type ClockMode, type ClockSource } from '../../../audio/notes/clock';
import { RATE_COLUMNS, RATE_GRID, noteValueAt, noteValueIndex } from '../../../audio/notes/timing';

/** The section of dimensions to clock on; `onPick` gets the new `clock` value ('' = the note value). */
export function ClockSection({ value, sources, onPick }: { value: unknown; sources: readonly ClockSource[]; onPick: (clock: string) => void }) {
  if (!sources.length) return null;
  const choice = parseClock(value);
  const mode: ClockMode = choice?.mode ?? 'step';
  const modeButton = (which: ClockMode, text: string, hint: string) => (
    <Button
      variant="ghost" size="sm" type="button" className="orbiters-react-ui__steps-rate orbiters-react-ui__clock-lane" aria-pressed={mode === which}
      data-hint={hint} onClick={() => mode !== which && onPick(clockInMode(value, which))}
    >
      {text}
    </Button>
  );
  return (
    <div className="orbiters-react-ui__clock" role="group" aria-label="From another dimension">
      <span className="orbiters-react-ui__steps-rates-head orbiters-react-ui__clock-head"
        data-hint="Follow another dimension's hits: its drums by lane, or every note of its melody or steps">From another dimension</span>
      {choice && (
        <span className="orbiters-react-ui__clock-lanes orbiters-react-ui__clock-modes" role="group" aria-label="How the hits play it">
          {modeButton('step', 'Step on hits', 'Each hit plays its next note, at the hits\' pace: every hit sounds.')}
          {modeButton('gate', 'Play on hits', 'It keeps its own note value and notes: a step plays only where a hit lands inside it; a rest stays a rest.')}
        </span>
      )}
      {sources.map((source) => {
        const mine = choice?.dimension === source.dimension;
        return (
          <div key={source.dimension} className="orbiters-react-ui__clock-source" data-on={mine || undefined} data-off={source.off || undefined}>
            <span className="orbiters-react-ui__clock-name"
              data-hint={source.off ? `${source.numeral} · ${source.generator} rests: a Rate on it plays its note value until it plays again` : `${source.numeral} · ${source.generator}: ${source.notes ? 'every note it plays is a hit' : 'pick the lanes whose hits make the steps'}`}>
              <span className="orbiters-react-ui__clock-numeral">{source.numeral}</span>
              {source.generator}
              {source.off && <span className="orbiters-react-ui__clock-kind">off</span>}
            </span>
            <span className="orbiters-react-ui__clock-lanes">
              {source.notes && (
                <Button
                  variant="ghost" size="sm" type="button" className="orbiters-react-ui__steps-rate orbiters-react-ui__clock-lane" aria-pressed={mine && choice?.lanes === 'notes'}
                  aria-label={`${source.numeral} · every note`}
                  data-hint={`Follows every note of ${source.numeral}: each one is a hit.`}
                  onClick={() => onPick(mine && choice?.lanes === 'notes' ? '' : formatClock({ dimension: source.dimension, lanes: 'notes', mode }))}
                >
                  Every note
                </Button>
              )}
              {source.lanes.map((lane) => {
                const lit = mine && choice?.lanes !== 'notes' && choice!.lanes.includes(lane.voice);
                return (
                  <Button
                    key={lane.voice} variant="ghost" size="sm" type="button" className="orbiters-react-ui__steps-rate orbiters-react-ui__clock-lane" aria-pressed={lit}
                    aria-label={`${source.numeral} · ${lane.name}`}
                    data-hint={`Follows ${source.numeral} · ${lane.name}: each of its hits is a hit. Tap more lanes to add them.`}
                    onClick={() => onPick(toggleClockLane(value, source.dimension, lane.voice))}
                  >
                    {lane.name}
                  </Button>
                );
              })}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The whole list: the note values, then the dimensions. `onPick` gets what to write: a note value
 * (`rate`, the clock cleared) or a clock (the note value kept for when it goes).
 */
export function RatePicker({ rate, clock, sources, onPick }: {
  rate: number;
  clock: unknown;
  sources: readonly ClockSource[];
  onPick: (changes: { rate?: number; clock: string }) => void;
}) {
  const choice = parseClock(clock);
  // Playing on hits, its own note value still plays: it stays picked, and another keeps the clock.
  const gate = choice?.mode === 'gate';
  return (
    <div className="orbiters-react-ui__steps-pop-body">
      <div className="orbiters-react-ui__steps-rates">
        {RATE_COLUMNS.map((column) => <span key={column} className="orbiters-react-ui__steps-rates-head">{column}</span>)}
        {RATE_GRID.flat().map((id, i) => {
          const index = id ? noteValueIndex(id) : -1;
          return (
            <Button
              variant="ghost" size="sm" key={`${id}-${i}`} type="button" className="orbiters-react-ui__steps-rate" aria-pressed={(!choice || gate) && index === rate}
              style={{ visibility: index >= 0 ? 'visible' : 'hidden' }}
              onClick={() => onPick({ rate: index, clock: gate ? String(clock) : '' })}
            >
              {id}
            </Button>
          );
        })}
      </div>
      <ClockSection value={clock} sources={sources} onPick={(next) => onPick({ clock: next })} />
    </div>
  );
}

/**
 * A Rate's button and its drop-up, the same on every surface: closed, the note value or what it follows
 * (`I · Kick+Snare +2`, lit; dim while the source rests); open, the list. A note value closes it.
 */
export function RateMenu({ rate, clock, sources, onPick, hint, hits }: {
  rate: number;
  clock: unknown;
  sources: readonly ClockSource[];
  onPick: (changes: { rate?: number; clock: string }) => void;
  /** The note value's hint (the Rate parameter's). */
  hint?: string;
  /** What each hit does, for the clocked hint ("each hit plays the next step"). */
  hits: string;
}) {
  const [open, setOpen] = React.useState(false);
  const clocked = clockWords(clock, sources);
  const noteValue = noteValueAt(rate).id;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost" size="sm" className="orbiters-react-ui__steps-drop orbiters-react-ui__rate-drop" aria-expanded={open}
          aria-label={`Rate · ${clocked ? clocked.text : noteValue}`}
          data-clocked={clocked ? (clocked.off ? 'off' : 'on') : undefined}
          data-hint={clocked
            ? (clocked.gate
              ? `${noteValue}, played on ${clocked.text}: a step plays only where a hit lands inside it; Swing waits. `
              : `On ${clocked.text}: ${hits}; Swing waits. `) + `${clocked.off ? `It plays on ${noteValue} until the source plays again. ` : ''}Tap to choose.`
            : [hint, 'Tap to choose.'].filter(Boolean).join(' ')}
        >
          <span className="orbiters-react-ui__steps-rate-name">{clocked ? (clocked.gate ? `${noteValue} · ${clocked.label}` : clocked.label) : noteValue}</span>
          <ChevronUp size={10} strokeWidth={1.2} />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="orbiters-react-ui__steps-pop" style={{ width: 'auto' }}>
        <RatePicker rate={rate} clock={clock} sources={sources} onPick={(changes) => { onPick(changes); if (changes.rate !== undefined && !clocked?.gate) setOpen(false); }} />
      </PopoverContent>
    </Popover>
  );
}
