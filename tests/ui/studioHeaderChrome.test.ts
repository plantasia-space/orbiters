/**
 * The studio header is a HEADER, and this is what that means in practice.
 *
 * The header is a fixed strip along the top of the studio: the session's name, and in a scored room
 * the score beside it. The thing that makes that safe is not its z-index — it is that nothing is
 * left underneath it: the header measures itself, publishes the strip it occupies, and every surface
 * that would otherwise run under it reserves that much room. Get this wrong and the header silently
 * eats the top of the app — a stage's own top-right close control, the reach of a MIDI-learn box,
 * the first row of chrome.
 *
 * It is a relationship between files that no single module owns, so it is asserted from source: the
 * header publishes, the studio reserves, the chat panel hangs below.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (relative: string) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const header = read('../../src/ui/react/studio/multiStage/StudioHeader.tsx');
const chatPanel = read('../../src/room/chat/mountRoomChatPanel.tsx');
const studio = read('../../src/ui/react/studio/multiStage/MultiStageStudio.tsx');

const CHROME_VAR = '--orbiters-top-chrome';

describe('studio header chrome', () => {
  it('publishes its measured height rather than a hardcoded one', () => {
    // Measured, because the bar is 2 rem on phones, 2.5 rem from `sm` up, and absent for an inline
    // roster — three answers no constant gives.
    expect(header).toContain(CHROME_VAR);
    expect(header).toMatch(/offsetHeight/);
  });

  it('reserves that strip in BOTH studio layouts, not just the one it was tested on', () => {
    // Desktop and mobile are separate style objects on the same root; a fix applied to one branch
    // leaves the other overlaid. Count the reservations, not just their presence.
    const reservations = studio.match(/paddingTop:\s*TOP_CHROME_INSET/g) ?? [];
    expect(reservations).toHaveLength(2);
  });

  it('keeps a mobile stage one full screen of what is LEFT below the bar', () => {
    // Stages are paged with scrollIntoView, one per view. A stage still sized to the whole viewport
    // would push the last one off the end and land paging mid-orbiter.
    expect(studio).toMatch(/MOBILE_STAGE_HEIGHT\s*=\s*`calc\(.*TOP_CHROME_INSET/s);
  });

  it('starts past the landscape rail instead of covering its top', () => {
    // The rail owns the full height of the left edge; a full-width header would sit over its first
    // control.
    expect(studio).toMatch(/left=\{isLandscape \? MOBILE_RAIL_W : 0\}/);
  });

  it('hangs the chat panel off the published height', () => {
    expect(chatPanel).toContain(`var(${CHROME_VAR}`);
    expect(chatPanel).not.toMatch(/topClearance="[\d.]+rem"/);
  });
});
