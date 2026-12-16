/**
 * Single source of truth for site content sourced from the church's content
 * doc. Edit here (not in page files) when service times, staff, ministries,
 * or contact details change.
 */

const serviceTimeZone = 'America/Los_Angeles';
/** How many minutes before a service starts we suggest arriving. */
const arrivalLeadMinutes = 15;
const timeFormatter = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: serviceTimeZone,
});

export const service = {
  day: 'Sunday',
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
  kidsNote: 'Kids programs available!',
  refreshmentsNote: 'Light refreshments are offered before and after service.',
  parkingNote: 'There should be plenty of street parking around the church.',
  locationNote: 'We are located in the main sanctuary.',
} as const;

/** One Sunday service. Times are local 24-hour "HH:MM" (Pacific). */
type SundayService = { label: string; start: string; end: string; kids: boolean };

/** The Sunday schedule until the first entry in `sundayScheduleChanges`. */
const baseSundayServices: ReadonlyArray<SundayService> = [
  { label: 'Worship Service', start: '10:00', end: '11:30', kids: true },
];

/**
 * Dated changes to the Sunday schedule. Each entry applies from its date (a
 * Sunday, "YYYY-MM-DD") until a later entry; dates before the first entry use
 * `baseSundayServices`. Every service time on the site comes from this data.
 * The page text (`schedule` below) is written for the first entry only.
 */
export const sundayScheduleChanges: ReadonlyArray<{
  from: string;
  services: ReadonlyArray<SundayService>;
}> = [
  // Second service launches Jan 31, 2027 (first 9:30, second 11:00).
  // Nursery and children's ministry run during the first service only.
  // End times are placeholders until the church confirms them.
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
 * The build date as "YYYY-MM-DD" in Pacific time (not UTC, which is already
 * tomorrow during a Pacific evening). It decides which schedule the pages
 * show. SITE_BUILD_DATE=YYYY-MM-DD overrides it, to preview another day.
 */
function resolveBuildDate() {
  const override = process.env.SITE_BUILD_DATE;
  if (!override) {
    const parts = new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone: serviceTimeZone,
    }).formatToParts(new Date());
    const part = (type: string) => parts.find((p) => p.type === type)?.value;
    return `${part('year')}-${part('month')}-${part('day')}`;
  }
  // Printing the parsed date back catches dates that do not exist (2027-02-30).
  const parsed = new Date(`${override}T00:00:00Z`);
  const isRealDate = !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === override;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(override) || !isRealDate) {
    throw new Error(
      `SITE_BUILD_DATE must be a real calendar date written as YYYY-MM-DD (for example 2027-01-31), but got "${override}".`,
    );
  }
  return override;
}

/** "9:30 AM" for a Pacific "HH:MM" time, or for the time `minutesEarlier` before it. */
function formatTime(time: string, minutesEarlier = 0) {
  // A January date, so -08:00 (PST) is the Pacific offset for this wall-clock time.
  return timeFormatter.format(Date.parse(`1970-01-04T${time}:00-08:00`) - minutesEarlier * 60_000);
}

/** A service's label, start time ("9:30 AM") and recommended arrival time ("9:15 AM"). */
const serviceTimes = (s: SundayService) => ({
  label: s.label,
  time: formatTime(s.start),
  arrival: formatTime(s.start, arrivalLeadMinutes),
});

// The page text is written for the one planned change: one service before
// it, and two after it with nursery and children’s ministry at the first.
const scheduleChange = sundayScheduleChanges[0];
const [only] = baseSundayServices.map(serviceTimes);
const [first, second] = scheduleChange.services.map(serviceTimes);
// "9:30" and "11:00", for where AM/PM is shared with another time or left out.
const [firstClock, secondClock] = [first, second].map((s) => s.time.replace(/\s*[AP]M$/, ''));
/** "11:00am" for "11:00 AM", the style of the site description. */
const compact = (time: string) => time.replace(/\s/, '').toLowerCase();

const oneService = {
  services: [only],
  times: only.time,
  kidsNote: service.kidsNote,
  /** An extra sentence for the Kids Check-In section; one service needs none. */
  kidsCheckInNote: '',
  startsPromptly: `Service starts promptly at ${only.time}.`,
};
const twoServices = {
  services: [first, second],
  times: `${firstClock} & ${second.time}`,
  kidsNote: `Children’s ministry at the ${firstClock} service`,
  kidsCheckInNote: `Nursery and children’s ministry run during the ${firstClock} service.`,
  startsPromptly: `The first service starts promptly at ${first.time} and the second service at ${second.time}.`,
};

const buildDate = resolveBuildDate();
const changeIsAhead = buildDate < scheduleChange.from;
// "January 31". The change is less than a year away, so the year is left out.
const changeDay = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(
  new Date(`${scheduleChange.from}T00:00:00Z`),
);

/**
 * The Sunday schedule text for the pages. A page built before the change can
 * still be served after it, so until then pages render every entry in
 * `variants` (the two-service text hidden) and a script in BaseLayout swaps
 * them in the browser from the change date (see global.css). A build on or
 * after the change has one variant, no announcement and no script.
 */
export const schedule = {
  /** Build date as "YYYY-MM-DD" in Pacific time (or SITE_BUILD_DATE). */
  buildDate,
  /** The schedule change, while it is still ahead of the build date. */
  upcoming: changeIsAhead
    ? {
        from: scheduleChange.from,
        announcement: `Starting ${changeDay}, we’re moving to two services: ${firstClock} and ${secondClock}. Nursery and children’s ministry are at ${firstClock}.`,
      }
    : undefined,
  /** Put `toggleClass` on every element that shows text from its variant. */
  variants: changeIsAhead
    ? [
        { ...oneService, toggleClass: 'schedule-before' },
        { ...twoServices, toggleClass: 'schedule-after' },
      ]
    : [{ ...twoServices, toggleClass: undefined }],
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
  /** Ends with the service times on the build date: "10am", or "9:30 and 11:00am". */
  description: `Christ Central East Bay is a Christ-centered church community in Berkeley, CA. Join us ${service.day}s at ${
    changeIsAhead
      ? `${compact(only.time).replace(':00', '')} — kids programs available`
      : `${firstClock} and ${compact(second.time)} — children’s ministry at the ${firstClock} service`
  }.`,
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
  churchCenterGroups: 'https://christcentraleastbay.churchcenter.com/groups',
  westminsterStandards: 'https://westminsterstandards.org/',
  /** Google Form where members request reimbursement for church expenses. */
  reimbursementForm: 'https://forms.gle/Kof3nwBBzM8JvKWJ6',
} as const;

/**
 * Our sister church across the Bay, for the small note that points guests in
 * San Francisco or on the Peninsula to it (SisterChurchNote.astro). These
 * facts are copied from christcentralsf.com. Its service times are its own:
 * they are not part of our Sunday schedule above and do not change with it.
 */
export const sisterChurch = {
  name: 'Christ Central SF',
  url: links.christCentralSF,
  city: 'Millbrae',
  serviceTimes: 'Sundays at 9:30 & 11:30 AM',
  venue: 'Millbrae Recreation Center',
  address: '477 Lincoln Cir, Millbrae, CA 94030',
} as const;

/** The first sentence of `story` and the second, for where the About page tells them apart. */
export const storyOrigin =
  'Christ Central East Bay was commissioned in 2026 as a church plant of Christ Central Presbyterian Church and the North America Presbytery West (KAPC).';
export const storyBeliefs =
  'As members of the Korean-American Presbyterian Church, we subscribe to the Westminster Standards.';

export const mission =
  'In humble reliance upon the grace of our Lord, we are committed to worshiping God, making disciples, and serving the body of Christ.';

export const story = `${storyOrigin} ${storyBeliefs}`;

/** `icon` is a name from src/components/Icon.astro. */
export const values = [
  { name: 'Worship', icon: 'music', blurb: 'Trusting God in all things' },
  { name: 'Community', icon: 'users', blurb: 'Doing life together' },
  { name: 'Growth', icon: 'book', blurb: 'Becoming more like Christ' },
  { name: 'Service', icon: 'heart', blurb: 'Loving others through action' },
  { name: 'Church Planting', icon: 'send', blurb: 'Spreading the Gospel' },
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

/** `id` is the ministry's anchor on the Ministries page; `icon` is a name from src/components/Icon.astro. */
export const ministries = [
  {
    id: 'kids',
    name: 'Kids Ministry',
    icon: 'smile',
    blurb:
      'A fun and safe environment where children learn about God in an engaging way.',
  },
  {
    id: 'youth',
    name: 'Youth Ministry',
    icon: 'compass',
    blurb:
      'A place for students to connect, grow, and discover their identity in Christ.',
  },
  {
    id: 'college',
    name: 'FiCB',
    icon: 'book',
    fullName: 'Fellowship in Christ Berkeley',
    blurb:
      'Our college ministry exists to help students deepen their faith in Christ.',
  },
  {
    id: 'groups',
    name: 'Community Groups',
    icon: 'users',
    blurb:
      'Build friendships and grow spiritually in a smaller, more personal setting.',
  },
  {
    id: 'outreach',
    name: 'Outreach',
    icon: 'heart',
    blurb: 'Serving our community and beyond with compassion and purpose.',
  },
] as const;

/** Where "Plan Your Visit" buttons and links lead. */
export const visitHref = '/visit/';

/**
 * Header links. The "Plan Your Visit" button beside them leads to the Visit
 * page, so that page has no link of its own here.
 */
export const nav = [
  { label: 'About', href: '/about/' },
  { label: 'Ministries', href: '/ministries/' },
  { label: 'Sermons', href: '/sermons/' },
  { label: 'This Week', href: '/this-week/' },
  { label: 'Give', href: '/give' },
] as const;

/** Links for members, shown in the footer only; the header stays newcomer-facing. */
export const memberNav = [{ label: 'Member Reimbursements', href: '/this-week/#reimbursements' }] as const;
