import { describe, expect, it } from 'vitest';
import { COLOURS, COLOUR_NAMES } from '$lib/i18n/strings';
import { GOAL_ICONS, ICONS } from '$lib/ui/icons/registry';

// Feedback 3: every colour picker offers one shared palette capped at 12 common colours,
// and the goal pickers offer exactly 12 icons.
describe('pickers', () => {
  it('caps the colour palette at 12 common colours with names', () => {
    expect(COLOURS).toHaveLength(12);
    expect(new Set(COLOURS).size).toBe(12);
    for (const c of COLOURS) expect(COLOUR_NAMES[c]).toBeTruthy();
  });
  it('offers exactly 12 goal icons that all exist in the registry', () => {
    expect(GOAL_ICONS).toHaveLength(12);
    expect(new Set(GOAL_ICONS).size).toBe(12);
    for (const i of GOAL_ICONS) expect(ICONS[i]).toBeTruthy();
  });
});
