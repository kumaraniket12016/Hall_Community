import assert from 'node:assert/strict';
import test from 'node:test';
import { applySampleAvailabilityPattern } from '../public/js/availability-pattern.js';

test('sample availability marks examples without replacing live restrictions', () => {
  const liveBookedDay = { status: 'booked', slots: {} };
  const liveMaintenanceDay = { status: 'maintenance', slots: {} };
  const livePartialDay = { status: 'partial', slots: { Morning: true } };
  const days = applySampleAvailabilityPattern({
    '2026-12-16': { status: 'available', slots: { Morning: true } },
    '2026-12-21': { status: 'available', slots: { Evening: true } },
    '2026-12-17': liveBookedDay,
    '2026-12-18': liveMaintenanceDay,
    '2026-12-19': livePartialDay
  });

  assert.equal(days['2026-12-16'].status, 'booked');
  assert.equal(days['2026-12-16'].isSamplePattern, true);
  assert.deepEqual(days['2026-12-16'].slots, {
    Morning: false,
    Evening: false,
    'Full day': false
  });
  assert.equal(days['2026-12-21'].status, 'maintenance');
  assert.equal(days['2026-12-21'].isSamplePattern, true);
  assert.equal(days['2026-12-17'], liveBookedDay);
  assert.equal(days['2026-12-18'], liveMaintenanceDay);
  assert.equal(days['2026-12-19'], livePartialDay);
});
