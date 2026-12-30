import assert from 'node:assert/strict';
import { test } from 'node:test';

import { showPrayerGuide } from '../src/data/site.ts';

test('This Week features the prayer guide from December 29 through January 31 Pacific time', () => {
  assert.equal(showPrayerGuide('2026-12-28'), false);
  assert.equal(showPrayerGuide('2026-12-29'), true);
  assert.equal(showPrayerGuide('2027-01-01'), true);
  assert.equal(showPrayerGuide('2027-01-31'), true);
  assert.equal(showPrayerGuide('2027-02-01'), false);
});
