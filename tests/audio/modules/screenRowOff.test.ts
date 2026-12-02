// @vitest-environment node
/**
 * A screen corner whose table row is switched off (FM's Feedback while D is off) takes no touch: it
 * does nothing then, so its place reads only, as it reads on the panel.
 */
import { describe, expect, it } from 'vitest';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { screenControls } from '../../../src/audio/modules/screenControls';

const fm = () => MODULE_CATALOG.get('ps.fm')!;
const sinks = { onParamChange: () => undefined, onParamCommit: () => undefined };
const feedback = (dOn: string) => {
  const built = screenControls(fm(), { dOn, feedback: 40 }, sinks, (_p, v) => String(v), (p) => p.caption ?? p.key)!;
  const corner = built.corners?.bottomLeft;
  return { ...(corner?.control as { onChange?: unknown; onCommit?: unknown }), hint: corner?.hint };
};

describe('a corner of a switched-off row', () => {
  it('takes no touch while its row is off, and takes it again once on', () => {
    expect(feedback('off')?.onChange).toBeUndefined();
    expect(feedback('off')?.onCommit).toBeUndefined();
    expect(feedback('off')?.hint).toBe('Off while D is off');
    expect(typeof feedback('on')?.onChange).toBe('function');
    expect(typeof feedback('on')?.onCommit).toBe('function');
  });
});
