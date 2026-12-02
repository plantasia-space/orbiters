/** The top of a load meter's panel: the flask, its word, and what that means for the device. */
import { LoadFlask } from 'plantasia.space-design/react';

import type { LoadStep } from '../../../../audio/modules/loadSteps';

export function LoadSummary({ total, step, word, note }: { total: number; step: LoadStep; word: string; note: string }) {
  return (
    <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
      <LoadFlask total={total} step={step} size={40} />
      <div>
        <div style={{ fontSize: 16, fontWeight: 700, lineHeight: 1.2 }}>{word}</div>
        <div style={{ fontSize: 12, opacity: 0.65, lineHeight: 1.45, marginTop: 2 }}>{note}</div>
      </div>
    </div>
  );
}
