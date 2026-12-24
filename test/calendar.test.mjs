// The calendar files behind the Visit page's "Add to your calendar" links
// (src/data/calendar.ts). No network and no build: `npm test` in the repository root.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { calendarFile, zonedTime } from '../src/data/calendar.ts';

const PACIFIC = 'America/Los_Angeles';
const utc = (date, time) => zonedTime(date, time, PACIFIC).toISOString();

describe('a time in Berkeley as a moment', () => {
  test('in winter Berkeley is eight hours behind UTC, in summer seven', () => {
    assert.equal(utc('2026-12-27', '10:00'), '2026-12-27T18:00:00.000Z');
    assert.equal(utc('2027-07-11', '09:30'), '2027-07-11T16:30:00.000Z');
  });

  // The clocks change at 2 AM on a Sunday, hours before a service: the service is at the new offset.
  test('a Sunday on which the clocks change', () => {
    assert.equal(utc('2027-03-14', '09:30'), '2027-03-14T16:30:00.000Z');
    assert.equal(utc('2027-03-14', '11:00'), '2027-03-14T18:00:00.000Z');
    assert.equal(utc('2027-11-07', '09:30'), '2027-11-07T17:30:00.000Z');
    assert.equal(utc('2027-11-07', '12:15'), '2027-11-07T20:15:00.000Z');
  });
});

describe('the calendar file', () => {
  const file = calendarFile({
    uid: 'sunday-2026-12-27-1000@www.christcentraleastbay.com',
    start: zonedTime('2026-12-27', '10:00', PACIFIC),
    end: zonedTime('2026-12-27', '11:30', PACIFIC),
    title: 'Sunday Worship at Christ Central East Bay',
    location: '1821 Catalina Ave, Berkeley, CA 94707',
    url: 'https://www.christcentraleastbay.com/visit/',
    made: new Date('2026-12-24T21:00:00Z'),
  });
  const lines = file.split('\r\n');

  test('holds the one event, with its times in UTC', () => {
    assert.deepEqual(lines, [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//christcentraleastbay.com//Sunday services//EN',
      'BEGIN:VEVENT',
      'UID:sunday-2026-12-27-1000@www.christcentraleastbay.com',
      'DTSTAMP:20261224T210000Z',
      'DTSTART:20261227T180000Z',
      'DTEND:20261227T193000Z',
      'SUMMARY:Sunday Worship at Christ Central East Bay',
      'LOCATION:1821 Catalina Ave\\, Berkeley\\, CA 94707',
      'URL:https://www.christcentraleastbay.com/visit/',
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ]);
  });

  // A longer line has to be folded, which this file does not do.
  test('has no line longer than iCalendar allows', () => {
    for (const line of lines) assert.ok(Buffer.byteLength(line) <= 75, `"${line}" is over 75 bytes.`);
  });
});
