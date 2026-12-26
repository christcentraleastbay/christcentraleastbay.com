// What can be said about Sunday from the clock alone: which services a date
// has, and what the pill at the top of the home page says at a given moment.
//
// The home page's script (Hero.astro) imports this file, and a script's
// imports are sent to every visitor with it. So this file imports nothing,
// and is given the schedule it works from (`sundaySchedule` in site.ts).
// Node loads it as it is for the tests (test/sunday.test.mjs).

/** One Sunday service. Times are local 24-hour "HH:MM", in the schedule's time zone. */
export interface SundayService {
  label: string;
  start: string;
  end: string;
  kids: boolean;
}

export interface SundaySchedule {
  /** The time zone the times are in, as Intl names it. */
  timeZone: string;
  /** The Sunday services until the first entry in `changes`. */
  services: ReadonlyArray<SundayService>;
  /** Dated changes: each applies from its date ("YYYY-MM-DD") until a later one. */
  changes: ReadonlyArray<{ from: string; services: ReadonlyArray<SundayService> }>;
}

/** The Sunday services on a given date ("YYYY-MM-DD"), schedule changes applied. */
export function servicesFor(schedule: SundaySchedule, date: string) {
  const change = [...schedule.changes].reverse().find((c) => c.from <= date);
  return change?.services ?? schedule.services;
}

/**
 * "YYYY-MM-DD" for the next `count` Sundays, counted from a date and a time
 * of day on it ("HH:MM"), both as the schedule's time zone has them. That
 * date counts if it is a Sunday, until its last service has ended: from then
 * on the next Sunday is the one a week later. (UTC here is only for the day
 * arithmetic.)
 */
export function sundaysFrom(schedule: SundaySchedule, date: string, time: string, count: number) {
  const day = new Date(`${date}T00:00:00Z`);
  // Local "HH:MM" strings sort in time order.
  const over = day.getUTCDay() === 0 && servicesFor(schedule, date).every((s) => s.end <= time);
  const daysToSunday = over ? 7 : (7 - day.getUTCDay()) % 7;
  return Array.from({ length: count }, (_, i) => new Date(day.getTime() + (daysToSunday + 7 * i) * 864e5).toISOString().slice(0, 10));
}

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
/** "9:30" for "09:30", and "1:15" for "13:15". */
const clock = (time: string) => `${Number(time.slice(0, 2)) % 12 || 12}${time.slice(2)}`;
const half = (time: string) => (time < '12:00' ? 'AM' : 'PM');
/** "10:00 AM" for one service, "9:30 or 11:00 AM" for two in the same half of the day. */
const startTimes = (services: ReadonlyArray<SundayService>) =>
  services
    .map((s, i) => {
      const next = services[i + 1];
      return next && half(next.start) === half(s.start) ? clock(s.start) : `${clock(s.start)} ${half(s.start)}`;
    })
    .join(' or ');

const monthDay = (month: number, day: number) => `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** Easter Sunday in a year, as "MM-DD", by the Gregorian reckoning Western churches keep. */
function easter(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return monthDay(Math.floor(n / 31), (n % 31) + 1);
}

/** The first Sunday of Advent in a year, as "MM-DD": the Sunday from November 27 to December 3. */
function adventSunday(year: number) {
  const day = 27 + ((7 - new Date(Date.UTC(year, 10, 27)).getUTCDay()) % 7);
  return day > 30 ? monthDay(12, day - 30) : monthDay(11, day);
}

/** A greeting for a date in Advent, at Christmas or on Easter Sunday, or null. */
function greeting(date: string) {
  const year = Number(date.slice(0, 4));
  const day = date.slice(5);
  if (day === '12-24' || day === '12-25') return 'Merry Christmas from all of us';
  if (day === easter(year)) return 'He is risen! Happy Easter';
  if (day >= adventSunday(year) && day < '12-24') return 'A blessed Advent to you';
  return null;
}

/**
 * What the pill at the top of the home page says at `now`, or null where its
 * own "Welcome to …" should stand. `live` is true while a service is on.
 *
 * On a Sunday it counts down to the next service and says when one is on. A
 * greeting for the season comes next, and on a Saturday with neither, a
 * reminder of tomorrow's times.
 */
export function welcomeMessage(now: Date, schedule: SundaySchedule): { text: string; live: boolean } | null {
  const parts: Record<string, string> = {};
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: schedule.timeZone,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  for (const part of formatter.formatToParts(now)) parts[part.type] = part.value;
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const minute = Number(parts.hour) * 60 + Number(parts.minute);

  if (parts.weekday === 'Sun') {
    const services = servicesFor(schedule, date);
    const next = services.find((s) => minute < minutes(s.end));
    if (next) {
      const wait = minutes(next.start) - minute;
      if (wait <= 0) return { text: 'We’re gathering right now. Come on in!', live: true };
      if (wait <= 60) {
        const which = services.length > 1 ? `The ${clock(next.start)} service` : 'Service';
        return { text: `${which} starts in ${wait} minute${wait === 1 ? '' : 's'}`, live: false };
      }
      return { text: `See you this morning at ${startTimes(services.filter((s) => minutes(s.start) > minute))}`, live: false };
    }
  }

  const season = greeting(date);
  if (season) return { text: season, live: false };

  if (parts.weekday === 'Sat') {
    // Date.UTC carries a day past the end of a month into the next month.
    const tomorrow = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day) + 1)).toISOString().slice(0, 10);
    return { text: `See you tomorrow at ${startTimes(servicesFor(schedule, tomorrow))}`, live: false };
  }
  return null;
}
