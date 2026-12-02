/**
 * @file src/ui/react/studio/sound/StepPatternsTile.tsx
 * @description A Step Sequencer's pattern controls in its own panel, in the Studio's drawer: which of
 * its two modes its screen shows (Notes: the Orbit; Patterns: the 16 rings, tapped to launch), Store,
 * and Copy, Paste, Clear and Undo for the pattern picked last. The same state and gestures as its play
 * surface (`stepPatternsEditor.ts`), so the two never disagree.
 */
import * as React from 'react';
import { FlatButton, ModulePanelTile, moduleFg } from 'plantasia.space-design/react/module-components';

import type { ParamValues, SlotPattern } from '../../../../rack/types';
import type { StepPatterns } from '../../../../rack/stepPatterns';
import { useSourceStepPatternsEditor } from '../../regions/stepPatternsEditor';
import { MOD_WORD } from '../../regions/surfaceShift';

type Values = Record<string, number | string>;

// Inline (the app has no Tailwind of its own, and the tile shows in hosts without the app's sheet).
const TILE: React.CSSProperties = { display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 10, minWidth: 0, height: '100%' };
const GROUP: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4 };
const grid = (cols: number): React.CSSProperties => ({ display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: 2 });

export interface StepPatternsTileProps {
  /** The voice its view state is kept under (the play surface's, so the two agree); none outside an Orbiter. */
  voiceId: string | null;
  dimensionId?: string;
  slot: { slotId: string; pattern?: SlotPattern };
  /** The slot's values, defaults filled. */
  values: Values;
  disabled?: boolean;
  writeValues(values: Values, commit: boolean): void;
  /** The set, and the values that go with it, in one undo step. */
  writePatterns(patterns: StepPatterns, values: Values): void;
}

export function StepPatternsTile({ voiceId, dimensionId, slot, values, disabled, writeValues, writePatterns }: StepPatternsTileProps) {
  const target = React.useMemo(() => ({ dimensionId, slot }), [dimensionId, slot]);
  const both = React.useCallback((_d: string | undefined, _s: string, patterns: StepPatterns, params: ParamValues) => writePatterns(patterns, params as Values), [writePatterns]);
  const editor = useSourceStepPatternsEditor(voiceId, target, values, null, writeValues, both);
  const patterns = editor.ui.view === 'patterns';
  // The drum sequencer's parts: small captions over groups of flat buttons, what plays one caption line.
  const button = (label: string, o: { on?: boolean; rest?: boolean; title: string; press: () => void }) => (
    <FlatButton className="h-[26px] px-[9px] text-[11px]" on={o.on} disabled={disabled || o.rest} title={o.title} onClick={o.press}>{label}</FlatButton>
  );
  const caption = (text: string, end?: string) => (
    <span style={{ display: 'flex', justifyContent: 'space-between', gap: 6, minWidth: 0, fontSize: 10, lineHeight: 1.2, whiteSpace: 'nowrap', color: moduleFg(55) }}>
      <span>{text}</span>
      {end && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', color: moduleFg(90) }} data-hint={end}>{end}</span>}
    </span>
  );
  const n = editor.selected;
  return (
    <ModulePanelTile title="Patterns" width={176}>
      <div style={TILE}>
        {caption('Plays', editor.view.waits ? `${editor.view.name} · ${editor.view.waits}` : `${editor.view.name}${editor.view.edited ? ' · edited' : ''}`)}
        <div style={GROUP}>
          {caption('Screen')}
          <div style={grid(2)}>
            {button('Orbit', { on: !patterns, title: 'The screen shows the Orbit, with the 16 patterns in its corner', press: () => editor.setView('notes') })}
            {button('Patterns', { on: patterns, title: 'The screen shows the 16 patterns as rings: tap one to launch it', press: () => editor.setView('patterns') })}
          </div>
        </div>
        <div style={GROUP}>
          {caption(`Edit · pattern ${n}`)}
          <div style={grid(3)}>
            {button('Store', { on: editor.storing, title: `Keep what plays in the playing pattern · then a pattern, to keep it there · ${MOD_WORD} + a pattern keeps it there at once`, press: editor.store })}
            {button('Copy', { title: `Copy pattern ${n}`, press: editor.copy })}
            {button('Paste', { rest: !editor.ui.clip, title: `Paste into pattern ${n}`, press: editor.paste })}
            {button('Clear', { title: `Empty pattern ${n}`, press: editor.clear })}
            {button('Undo', { rest: !editor.ui.undo, title: 'Take the last Store, Paste, Clear, Euclid write or Mutate back', press: editor.undo })}
          </div>
        </div>
      </div>
    </ModulePanelTile>
  );
}
