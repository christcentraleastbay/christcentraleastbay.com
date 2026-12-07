/**
 * Single source of truth for site content sourced from the church's content
 * doc. Edit here (not in page files) when service times, staff, ministries,
 * or contact details change.
 */

const serviceTimeZone = 'America/Los_Angeles';
const serviceDay = 'Sunday';
/** How many minutes before a service starts we suggest arriving. */
const arrivalLeadMinutes = 15;
const kidsProgramsAvailable = 'Kids programs available';
const timeFormatter = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: serviceTimeZone,
});

/** One Sunday service. Times are local 24-hour "HH:MM" (Pacific). */
type SundayService = { label: string; start: string; end: string; kids: boolean };

/** The Sunday schedule until the first entry in `sundayScheduleChanges`. */
const baseSundayServices: ReadonlyArray<SundayService> = [
  { label: 'Worship Service', start: '10:00', end: '11:30', kids: true },
];

/**
 * Dated changes to the Sunday schedule. Each entry applies from its date (a
 * Sunday, "YYYY-MM-DD", Pacific) until a later entry; dates before the first
 * entry use `baseSundayServices`. Keep the entries in date order.
 *
 * Everything the site says about service times is derived from this data:
 * the page text, the meta description, and the structured data. See
 * `schedule` below and "Service schedule changes" in the README.
 */
export const sundayScheduleChanges: ReadonlyArray<{
  from: string;
  services: ReadonlyArray<SundayService>;
}> = [
  // Second service launches Jan 31, 2027 (first 9:30, second 11:00).
  // Nursery and children's ministry run during the first service only.
  // End times are placeholders until the church confirms them. They are used
  // only by the structured data, and this is the only place they are written.
  {
    from: '2027-01-31',
    services: [
      { label: 'First Service', start: '09:30', end: '10:45', kids: true },
      { label: 'Second Service', start: '11:00', end: '12:15', kids: false },
    ],
  },
];

/** The Sunday services on a given date ("YYYY-MM-DD"), schedule changes applied. */
export function servicesOn(date: string) {
  const change = [...sundayScheduleChanges].reverse().find((c) => c.from <= date);
  return change?.services ?? baseSundayServices;
}

/**
 * The date the site is being built, as "YYYY-MM-DD" in Pacific time (not UTC,
 * which is already tomorrow during a Pacific evening). It decides which
 * schedule the pages show. Set SITE_BUILD_DATE=YYYY-MM-DD to build as if it
 * were another day, e.g. to preview the site after a schedule change.
 */
function resolveBuildDate() {
  const override = process.env.SITE_BUILD_DATE;
  if (override) {
    const parsed = new Date(`${override}T00:00:00Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(override) ||
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== override
    ) {
      throw new Error(
        `SITE_BUILD_DATE must be a real calendar date written as YYYY-MM-DD (for example 2027-01-31), but got "${override}".`,
      );
    }
    return override;
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: serviceTimeZone,
  }).formatToParts(new Date());
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** "a", "a and b", or "a, b, and c". */
function joinList(items: string[], word = 'and') {
  return items.length <= 2
    ? items.join(` ${word} `)
    : `${items.slice(0, -1).join(', ')}, ${word} ${items[items.length - 1]}`;
}

/** Display forms of a Pacific "HH:MM" time, optionally some minutes earlier. */
function clockTime(time: string, minutesEarlier = 0) {
  // A January date, so -08:00 (PST) is the Pacific offset for this wall-clock time.
  const date = new Date(Date.parse(`1970-01-04T${time}:00-08:00`) - minutesEarlier * 60_000);
  const parts = timeFormatter.formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    /** "9:30 AM" */
    time: timeFormatter.format(date),
    /** "9:30" */
    clock: `${part('hour')}:${part('minute')}`,
    hour: part('hour'),
    onTheHour: part('minute') === '00',
    /** "AM" or "PM" */
    period: part('dayPeriod'),
  };
}

/** Everything the pages say about one Sunday schedule, derived from its services. */
function describeSchedule(sundayServices: ReadonlyArray<SundayService>) {
  const services = sundayServices.map((s) => ({
    label: s.label,
    kids: s.kids,
    ...clockTime(s.start),
    /** Recommended arrival time, e.g. "9:15 AM". */
    arrival: clockTime(s.start, arrivalLeadMinutes).time,
  }));
  // AM/PM is written once, after the last time, when every service shares it.
  const sharedPeriod = services.every((s) => s.period === services[0].period);
  const showPeriod = (i: number) => !sharedPeriod || i === services.length - 1;
  const allOnTheHour = services.every((s) => s.onTheHour);

  const kidsServices = services.filter((s) => s.kids);
  /** The kids-program times, e.g. "9:30", when only some services have them. */
  const kidsOnlyAt =
    kidsServices.length > 0 && kidsServices.length < services.length
      ? joinList(kidsServices.map((s) => s.clock))
      : undefined;
  const kidsService = kidsOnlyAt && `the ${kidsOnlyAt} service${kidsServices.length > 1 ? 's' : ''}`;
  const kidsNote = kidsService
    ? `Kids programs at ${kidsService}`
    : kidsServices.length > 0
      ? `${kidsProgramsAvailable}!`
      : '';

  /** "10am" or "9:30 and 11:00am", for the meta description. */
  const compactTimes = joinList(
    services.map(
      (s, i) => (allOnTheHour ? s.hour : s.clock) + (showPeriod(i) ? s.period.toLowerCase() : ''),
    ),
  );

  return {
    /** Each service with its label, start time ("9:30 AM") and arrival time. */
    services,
    /** "10:00 AM" or "9:30 & 11:00 AM" */
    times: joinList(
      services.map((s, i) => (showPeriod(i) ? s.time : s.clock)),
      '&',
    ),
    kidsOnlyAt,
    /** "Kids programs available!" or "Kids programs at the 9:30 service" */
    kidsNote,
    /** A sentence for the Kids Check-In section when only some services have kids programs. */
    kidsCheckInNote: kidsService && `Nursery and kids programs run during ${kidsService}.`,
    startsPromptly:
      services.length > 1
        ? `${joinList(
            services.map((s, i) =>
              i === 0
                ? `The ${s.label.toLowerCase()} starts promptly at ${s.time}`
                : `the ${s.label.toLowerCase()} at ${s.time}`,
            ),
          )}.`
        : `Service starts promptly at ${services[0].time}.`,
    /** The closing sentence of the site description. */
    invitation: `Join us ${serviceDay}s at ${compactTimes}${
      kidsNote ? ` — ${kidsNote.charAt(0).toLowerCase()}${kidsNote.slice(1).replace(/!$/, '')}` : ''
    }.`,
  };
}

type ScheduleText = ReturnType<typeof describeSchedule>;

/** The short note shown ahead of a schedule change, e.g. "Starting January 31, …". */
function announceChange(from: string, next: ScheduleText, current: ScheduleText, today: string) {
  // Name the year only when the change is a year or more away.
  const yearAway = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  const date = new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: from >= yearAway ? 'numeric' : undefined,
    timeZone: 'UTC',
  }).format(new Date(`${from}T00:00:00Z`));
  const count = next.services.length;
  const countWord = ['zero', 'one', 'two', 'three', 'four'][count] ?? String(count);
  const times = joinList(next.services.map((s) => s.clock));
  const change =
    count !== current.services.length
      ? `we’re moving to ${countWord} service${count > 1 ? 's' : ''}: ${times}`
      : `our ${serviceDay} service${count > 1 ? 's move' : ' moves'} to ${times}`;
  const kids = next.kidsOnlyAt ? ` Nursery and kids’ ministry are at ${next.kidsOnlyAt}.` : '';
  return `Starting ${date}, ${change}.${kids}`;
}

const buildDate = resolveBuildDate();
const currentSchedule = describeSchedule(servicesOn(buildDate));
// Only the next change after the build date matters to a build. Later entries
// are picked up by later builds.
const nextChange = sundayScheduleChanges.find((c) => c.from > buildDate);
const nextSchedule = nextChange && describeSchedule(nextChange.services);
const scheduleVariants: Array<ScheduleText & { toggleClass?: string }> = nextSchedule
  ? [
      { ...currentSchedule, toggleClass: 'schedule-before' },
      { ...nextSchedule, toggleClass: 'schedule-after' },
    ]
  : [currentSchedule];

/**
 * The Sunday schedule as the pages show it, chosen by the build date.
 *
 * The site is rebuilt only now and then, so a page built before a schedule
 * change can still be served after it. To stay right, pages render the
 * schedule text once per entry in `variants`: the schedule on the build date
 * and, if a change is coming, the one after it, hidden. A small script in
 * BaseLayout swaps them in the browser once the change date arrives (the
 * `schedule-before` / `schedule-after` rules in global.css). A build made on
 * or after the change has a single variant, no announcement and no script.
 */
export const schedule = {
  /** Build date as "YYYY-MM-DD" in Pacific time (or SITE_BUILD_DATE). */
  buildDate,
  current: currentSchedule,
  /** The next schedule change after the build date, if one is planned. */
  upcoming:
    nextChange && nextSchedule
      ? {
          from: nextChange.from,
          announcement: announceChange(nextChange.from, nextSchedule, currentSchedule, buildDate),
        }
      : undefined,
  /** Put `toggleClass` on every element that shows text from its variant. */
  variants: scheduleVariants,
};

export const site = {
  name: 'Christ Central East Bay',
  shortName: 'CCEB',
  tagline: 'A Place to Belong, Believe, and Become',
  /** Document title for the home page; other pages use `<title> · <name>`. */
  homeTitle: 'Christ Central East Bay — Church in Berkeley, CA',
  subtext:
    'We are a Christ-centered community passionate about loving God, serving others, and growing together in faith.',
  welcome:
    'Whether you’ve been following Jesus for years or you’re just starting to explore faith, you are welcome here. At Christ Central East Bay, you’ll find a community of real people growing together, supporting one another, and discovering God’s purpose for our lives.',
  /** Ends with the service times in effect on the build date. */
  description: `Christ Central East Bay is a Christ-centered church community in Berkeley, CA. ${currentSchedule.invitation}`,
} as const;

export const service = {
  day: serviceDay,
  timeZone: serviceTimeZone,
  address: '1821 Catalina Ave, Berkeley, CA 94707',
  /** Structured address, kept in sync with `address`, for structured data. */
  postalAddress: {
    streetAddress: '1821 Catalina Ave',
    addressLocality: 'Berkeley',
    addressRegion: 'CA',
    postalCode: '94707',
    addressCountry: 'US',
  },
  /** Coordinates from the church's Google Business Profile listing. */
  geo: { latitude: 37.8925418, longitude: -122.2795421 },
  /** Directions link; the query is `address`, so keep the two in sync. */
  mapsUrl: 'https://maps.google.com/?q=1821+Catalina+Ave,+Berkeley,+CA+94707',
  /** Stable link to the church's own Google Maps listing (Business Profile). */
  mapsPlaceUrl: 'https://www.google.com/maps?cid=3535235335754445150',
  /** For a single service with kids programs; pages use `schedule` for the day's note. */
  kidsNote: `${kidsProgramsAvailable}!`,
  refreshmentsNote: 'Light refreshments are offered before and after service.',
  parkingNote: 'There should be plenty of street parking around the church.',
  locationNote: 'We are located in the main sanctuary.',
} as const;

export const contact = {
  email: 'office@christcentraleastbay.com',
  socialHandle: '@Christcentraleastbay',
  instagramUrl: 'https://www.instagram.com/christcentraleastbay',
  youtubeUrl: 'https://youtube.com/@christcentraleastbay',
} as const;

export const links = {
  christCentralSF: 'https://www.christcentralsf.com/',
  churchCenter: 'https://christcentraleastbay.churchcenter.com/',
  westminsterStandards: 'https://westminsterstandards.org/',
} as const;

export const mission =
  'In humble reliance upon the grace of our Lord, we are committed to worshiping God, making disciples, and serving the body of Christ.';

export const story =
  'Christ Central East Bay was commissioned in 2026 as a church plant of Christ Central Presbyterian Church and the North America Presbytery West (KAPC). As members of the Korean-American Presbyterian Church, we subscribe to the Westminster Standards.';

export const values = [
  { name: 'Worship', blurb: 'Trusting God in all things' },
  { name: 'Community', blurb: 'Doing life together' },
  { name: 'Growth', blurb: 'Becoming more like Christ' },
  { name: 'Service', blurb: 'Loving others through action' },
  { name: 'Church Planting', blurb: 'Spreading the Gospel' },
] as const;

export const staff = [
  { role: 'Pastors', people: ['Simon Yang', 'Tony Chang'] },
  { role: 'Directors', people: ['Eunsook Park', 'Grace Sui'] },
  { role: 'Elder', people: ['Billy Kim'] },
  {
    role: 'Ordained Deacons',
    people: [
      'Brian Kim',
      'Dan Ha',
      'James Won',
      'Rob Hoang',
      'Sam Lee',
      'Sam Min',
      'Sammy Pak',
      'Tommy Lee',
      'William Wong',
    ],
  },
  {
    role: 'Deacons',
    people: [
      'Josiah Song',
      'Justine Won',
      'Katrina Kim',
      'Loriann Song',
      'Luxi Choi',
      'Minji Lee',
      'Suddie Choi',
    ],
  },
] as const;

export const ministries = [
  {
    name: 'Kids Ministry',
    blurb:
      'A fun and safe environment where children learn about God in an engaging way.',
  },
  {
    name: 'Youth Ministry',
    blurb:
      'A place for students to connect, grow, and discover their identity in Christ.',
  },
  {
    name: 'FiCB',
    fullName: 'Fellowship in Christ Berkeley',
    blurb:
      'Our college ministry exists to help students deepen their faith in Christ.',
  },
  {
    name: 'Community Groups',
    blurb:
      'Build friendships and grow spiritually in a smaller, more personal setting.',
  },
  {
    name: 'Outreach',
    blurb: 'Serving our community and beyond with compassion and purpose.',
  },
] as const;

export const nav = [
  { label: 'About', href: '/about/' },
  { label: "I'm New", href: '/im-new/' },
  { label: 'Connect', href: '/connect/' },
  { label: 'Resources', href: '/#resources' },
  { label: 'Give', href: '/give' },
  { label: 'Contact', href: '/#contact' },
] as const;
