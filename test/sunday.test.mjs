// What the pill at the top of the home page says, hour by hour, and which
// Sundays are the coming ones at the time of a build (src/data/sunday.ts).
// No network and no build: `npm test` in the repository root.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { servicesFor, sundaysFrom, welcomeMessage } from '../src/data/sunday.ts';

const one = { label: 'Worship Service', start: '10:00', end: '11:30', kids: true };
const first = { label: 'First Service', start: '09:30', end: '10:45', kids: true };
const second = { label: 'Second Service', start: '11:00', end: '12:15', kids: false };
const schedule = { timeZone: 'America/Los_Angeles', services: [one], changes: [{ from: '2027-01-31', services: [first, second] }] };
/** A moment in Berkeley, from its date and time there and its offset from UTC (-08:00 in winter, -07:00 in summer). */
const at = (local, offset = '-08:00') => welcomeMessage(new Date(`${local}:00${offset}`), schedule);
const says = (local, text, offset) => assert.deepEqual(at(local, offset), text === null ? null : { text, live: false });

describe('the services on a date', () => {
  test('a change applies from its date on', () => {
    assert.deepEqual(servicesFor(schedule, '2027-01-24'), [one]);
    assert.deepEqual(servicesFor(schedule, '2027-01-31'), [first, second]);
    assert.deepEqual(servicesFor(schedule, '2027-06-06'), [first, second]);
  });
});

describe('the coming Sundays', () => {
  const from = (date, time, count = 1) => sundaysFrom(schedule, date, time, count);

  test('from a weekday, the Sunday after it and the ones that follow, across months and years', () => {
    // The Wednesday afternoon rebuild (workers/monthly-rebuild/wrangler.jsonc).
    assert.deepEqual(from('2026-12-23', '14:00', 3), ['2026-12-27', '2027-01-03', '2027-01-10']);
    assert.deepEqual(from('2027-01-09', '23:59'), ['2027-01-10']);
  });

  test('a Sunday counts until its last service has ended', () => {
    for (const time of ['00:00', '09:59', '10:00', '11:29']) assert.deepEqual(from('2027-01-10', time, 2), ['2027-01-10', '2027-01-17']);
    // Two services: the first has ended, and the second has not.
    assert.deepEqual(from('2027-01-31', '10:45'), ['2027-01-31']);
    assert.deepEqual(from('2027-01-31', '12:14'), ['2027-01-31']);
  });

  test('once it has ended, the next Sunday is a week away', () => {
    assert.deepEqual(from('2027-01-10', '11:30', 2), ['2027-01-17', '2027-01-24']);
    assert.deepEqual(from('2027-01-31', '12:15'), ['2027-02-07']);
  });

  test('an on-demand sermon rebuild on Sunday afternoon or evening starts with next Sunday', () => {
    assert.deepEqual(from('2027-01-10', '14:30'), ['2027-01-17']);
    assert.deepEqual(from('2027-06-06', '20:15'), ['2027-06-13']);
  });

  test('the Sunday before a change to the schedule ends by the old times, and the one it moves on to has the new ones', () => {
    assert.deepEqual(from('2027-01-24', '11:45'), ['2027-01-31']);
    assert.deepEqual(servicesFor(schedule, from('2027-01-24', '16:00')[0]), [first, second]);
  });

  test('the rebuild early on the day of a change counts that day', () => {
    // 1 AM, from the "0 9 31 1 *" trigger.
    assert.deepEqual(from('2027-01-31', '01:00'), ['2027-01-31']);
  });
});

describe('a Sunday with one service', () => {
  // January 10, 2027 is a Sunday outside any season.
  test('early in the morning it says when', () => says('2027-01-10T07:30', 'See you this morning at 10:00 AM'));
  test('in the last hour it counts down', () => {
    says('2027-01-10T09:00', 'Service starts in 60 minutes');
    says('2027-01-10T09:35', 'Service starts in 25 minutes');
    says('2027-01-10T09:59', 'Service starts in 1 minute');
  });
  test('while the service is on it says so, and is live', () => {
    for (const time of ['10:00', '10:45', '11:29']) {
      assert.deepEqual(at(`2027-01-10T${time}`), { text: 'We’re gathering right now. Come on in!', live: true });
    }
  });
  test('once it has ended the pill is its own again', () => says('2027-01-10T11:30', null));
});

describe('a Sunday with two services', () => {
  test('the morning names both, the countdown names the next', () => {
    says('2027-01-31T07:00', 'See you this morning at 9:30 or 11:00 AM');
    says('2027-01-31T09:10', 'The 9:30 service starts in 20 minutes');
  });
  test('between them it counts down to the second', () => says('2027-01-31T10:50', 'The 11:00 service starts in 10 minutes'));
  test('each is live in its turn', () => {
    assert.equal(at('2027-01-31T10:00').live, true);
    assert.equal(at('2027-01-31T11:30').live, true);
    says('2027-01-31T12:15', null);
  });
});

describe('the other days', () => {
  test('a weekday says nothing', () => says('2027-01-13T12:00', null));
  test('Saturday says when tomorrow’s services are, the schedule change applied', () => {
    says('2027-01-23T15:00', 'See you tomorrow at 10:00 AM');
    says('2027-01-30T15:00', 'See you tomorrow at 9:30 or 11:00 AM');
  });
  test('the day is Berkeley’s, not UTC’s: Saturday evening there is already Sunday in UTC', () => {
    says('2027-01-09T21:00', 'See you tomorrow at 10:00 AM');
  });
  test('in summer, when Berkeley is an hour nearer UTC, the times are still its own', () => {
    says('2027-07-11T09:10', 'The 9:30 service starts in 20 minutes', '-07:00');
    assert.equal(at('2027-07-11T09:35', '-07:00').live, true);
  });
});

describe('greetings for the season', () => {
  test('Advent runs from its first Sunday to December 23', () => {
    // Advent Sunday is November 29 in 2026 and November 28 in 2027.
    says('2026-11-27T12:00', null);
    says('2026-11-30T12:00', 'A blessed Advent to you');
    says('2026-12-23T12:00', 'A blessed Advent to you');
    says('2027-11-26T12:00', null);
    says('2027-11-29T12:00', 'A blessed Advent to you');
  });
  test('Christmas Eve and Christmas Day', () => {
    says('2026-12-24T12:00', 'Merry Christmas from all of us');
    says('2026-12-25T12:00', 'Merry Christmas from all of us');
    says('2026-12-28T12:00', null);
  });
  test('Easter Sunday, once the services are over', () => {
    // March 28 in 2027, April 16 in 2028, both in daylight time.
    says('2027-03-28T08:00', 'See you this morning at 9:30 or 11:00 AM', '-07:00');
    says('2027-03-28T13:00', 'He is risen! Happy Easter', '-07:00');
    says('2028-04-16T13:00', 'He is risen! Happy Easter', '-07:00');
    says('2027-03-29T13:00', null, '-07:00');
  });
  test('a Sunday in Advent still counts down, and a Saturday in Advent gives the greeting', () => {
    says('2026-12-13T09:40', 'Service starts in 20 minutes');
    says('2026-12-12T12:00', 'A blessed Advent to you');
  });
});
