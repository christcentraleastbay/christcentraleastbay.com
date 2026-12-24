// A calendar file (.ics) for one Sunday service, for the Visit page's "Add to
// your calendar" links (src/pages/visit/[service].ics.ts). Imports nothing,
// so Node loads it as it is for the tests (test/calendar.test.mjs).

/**
 * The moment a wall-clock time falls at in a time zone: `date` is
 * "YYYY-MM-DD" and `time` is "HH:MM" there. The zone's offset is read at the
 * moment itself, so a Sunday on which the clocks change still comes out right.
 */
export function zonedTime(date: string, time: string, timeZone: string) {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  /** How far the zone's clock is ahead of UTC at a moment, in milliseconds. */
  const offset = (moment: number) => {
    const parts: Record<string, string> = {};
    for (const part of formatter.formatToParts(moment)) parts[part.type] = part.value;
    return Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`) - moment;
  };
  // A first guess with the offset at the same reading on UTC's clock, then the offset at that guess.
  return new Date(wall - offset(wall - offset(wall)));
}

/** "20261227T180000Z" */
const stamp = (moment: Date) => moment.toISOString().replace(/[-:]|\.\d{3}/g, '');
/** Text as iCalendar writes it: commas, semicolons and backslashes escaped. */
const escaped = (text: string) => text.replace(/[\\;,]/g, '\\$&');

export interface CalendarEvent {
  /** Stays the same for the same event however often the file is made, so a calendar that has it does not add it twice. */
  uid: string;
  start: Date;
  end: Date;
  title: string;
  location: string;
  /** A page about the event. */
  url: string;
  /** When the file was made. */
  made: Date;
}

/** A calendar file holding one event, with its times in UTC, which every calendar reads the same way. */
export function calendarFile({ uid, start, end, title, location, url, made }: CalendarEvent) {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//christcentraleastbay.com//Sunday services//EN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${stamp(made)}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${escaped(title)}`,
    `LOCATION:${escaped(location)}`,
    `URL:${url}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}
