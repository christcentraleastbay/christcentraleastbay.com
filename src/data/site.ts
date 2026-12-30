/**
 * Single source of truth for site content sourced from the church's content
 * doc. Edit here (not in page files) when service times, staff, ministries,
 * or contact details change.
 */

import { TIME_ZONE } from './feed-rules.ts';
import { servicesFor, sundaysFrom, type SundaySchedule, type SundayService } from './sunday.ts';

// Defined in feed-rules.ts, beside the rules for the feeds, which read their dates in it.
const serviceTimeZone = TIME_ZONE;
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
  parkingNote:
    'Parking is on the street around the church, and there’s usually room on Sunday mornings. Street parking on Catalina Ave is free. Solano Ave, one block south, has parking meters, so check the posted signs there.',
  /** Getting here by BART or bus, one paragraph each: from El Cerrito Plaza, from Downtown Berkeley, and on foot. */
  transitNotes: [
    'The closest BART station is El Cerrito Plaza, about 1.5 miles away. From there, AC Transit line 27 runs down Colusa Ave every 30 minutes on Sunday mornings. The ride takes about 6 minutes, and the stop at Colusa Ave & Thousand Oaks School is less than a block from the church.',
    'From Downtown Berkeley BART, line 27 takes about 11 minutes to Solano Ave & Colusa Ave, about a block and a half away. Line 18 also stops at Solano & Colusa and runs about every 20 minutes on Sundays.',
    'Walking from either BART station takes about 30–35 minutes.',
  ],
  /** What is on the step-free level. The Visit page follows it with an offer of help by email. */
  accessibilityNote:
    'The entrance on San Pedro Ave is step-free. The sanctuary and accessible restrooms are on that same level, so everything for Sunday worship is reachable without stairs.',
  locationNote: 'We are located in the main sanctuary.',
} as const;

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

/** The whole Sunday schedule, for what works the services out from the clock (src/data/sunday.ts). */
export const sundaySchedule: SundaySchedule = {
  timeZone: serviceTimeZone,
  services: baseSundayServices,
  changes: sundayScheduleChanges,
};

/** The Sunday services on a given date ("YYYY-MM-DD"), schedule changes applied. */
export const servicesOn = (date: string) => servicesFor(sundaySchedule, date);

/**
 * When the site is built, in Pacific time (not UTC, which is already
 * tomorrow from 4 or 5 PM Pacific): the date as "YYYY-MM-DD", which decides
 * which schedule the pages show, and the time of day as "HH:MM", which
 * decides whether a Sunday's services are still to come.
 * SITE_BUILD_DATE=YYYY-MM-DD overrides the date, to preview another day, and
 * the time is then the start of that day.
 */
function resolveBuild() {
  const override = process.env.SITE_BUILD_DATE;
  if (!override) {
    const parts = new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: serviceTimeZone,
    }).formatToParts(new Date());
    const part = (type: string) => parts.find((p) => p.type === type)?.value;
    return { date: `${part('year')}-${part('month')}-${part('day')}`, time: `${part('hour')}:${part('minute')}` };
  }
  // Printing the parsed date back catches dates that do not exist (2027-02-30).
  const parsed = new Date(`${override}T00:00:00Z`);
  const isRealDate = !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === override;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(override) || !isRealDate) {
    throw new Error(
      `SITE_BUILD_DATE must be a real calendar date written as YYYY-MM-DD (for example 2027-01-31), but got "${override}".`,
    );
  }
  return { date: override, time: '00:00' };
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

const { date: buildDate, time: buildTime } = resolveBuild();

/** Feature the guide on This Week a few days early. Both dates are inclusive, in Pacific time. */
export function showPrayerGuide(date = buildDate) {
  return '2026-12-29' <= date && date <= '2027-01-31';
}

/**
 * "YYYY-MM-DD" for the next `count` Sundays, counted from the build. A build
 * on a Sunday counts that Sunday until its last service has ended. Any
 * later build, including the on-demand sermon build, starts with next Sunday.
 */
export const upcomingSundays = (count: number) => sundaysFrom(sundaySchedule, buildDate, buildTime, count);

const [nextSunday] = upcomingSundays(1);
/**
 * The coming Sunday and its services, for the Visit and Members pages' "Add to your
 * calendar" links: each service with the calendar file that holds it
 * (src/pages/visit/[service].ics.ts) and the link's words.
 */
export const comingSunday = {
  date: nextSunday,
  services: servicesOn(nextSunday).map((s, _, all) => ({
    ...s,
    file: `sunday-${s.start.replace(':', '')}.ics`,
    linkText: `Add ${all.length > 1 ? `the ${formatTime(s.start).replace(/\s*[AP]M$/, '')} service` : 'this Sunday'} to your calendar`,
  })),
};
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

/**
 * The picture a link to each page is shared with (its og:image): one card,
 * with that page's words on it. `heading` is the card's large lines, the
 * words between asterisks picked out in the accent colour, and `label` is the
 * pill under them. The service times are left off: they change, and a card
 * that has been shared stays as it was.
 *
 * scripts/build-share-assets.mjs draws each into public/images/ as `file`.
 * Run it again when the words here change. A page names its card with
 * BaseLayout's `card`.
 */
export const shareCards = {
  home: {
    file: 'og-share.jpg',
    heading: ['A place to', '*belong*,', '*believe*,', 'and *become*.'],
    label: `${service.day}s in ${service.postalAddress.addressLocality}, ${service.postalAddress.addressRegion}`,
  },
  visit: {
    file: 'og-visit.jpg',
    heading: ['We can’t', 'wait to', '*meet you*.'],
    label: `${service.postalAddress.streetAddress}, ${service.postalAddress.addressLocality}`,
  },
  about: { file: 'og-about.jpg', heading: ['Our *story*,', 'our *mission*,', 'our *people*.'], label: 'About us' },
  ministries: { file: 'og-ministries.jpg', heading: ['Life is', '*better*', '*together*.'], label: 'Our ministries' },
  sermons: { file: 'og-sermons.jpg', heading: ['Hear', 'the *Word*.'], label: 'A new sermon every week' },
  thisWeek: { file: 'og-this-week.jpg', heading: ['Catch up,', 'and get ready', 'for *Sunday*.'], label: 'This week at church' },
  members: { file: 'og-members.jpg', heading: ['For our', '*church*', '*family*.'], label: 'Member resources' },
} as const;

export const contact = {
  email: 'office@christcentraleastbay.com',
  instagramUrl: 'https://www.instagram.com/christcentraleastbay',
  youtubeUrl: 'https://youtube.com/@christcentraleastbay',
} as const;

export const links = {
  christCentralSF: 'https://www.christcentralsf.com/',
  churchCenter: 'https://christcentraleastbay.churchcenter.com/',
  churchCenterGroups: 'https://christcentraleastbay.churchcenter.com/groups',
  prayerGuide: 'https://files.christcentraleastbay.com/2027/31-days-of-prayer.pdf',
  westminsterStandards: 'https://westminsterstandards.org/',
  /** Google Form where members request reimbursement for church expenses. */
  reimbursementForm: 'https://forms.gle/Kof3nwBBzM8JvKWJ6',
} as const;

/**
 * The two classes in the About page's "Become a Member" section. Each class
 * is its own Church Center event, so both lines change when the next one is
 * scheduled: `date` is the day as the page shows it, and `registerUrl` is
 * that event's registration page.
 */
export const classes = {
  membership: {
    date: 'Feb 21',
    registerUrl: 'https://christcentraleastbay.churchcenter.com/registrations/events/4011057',
  },
  baptismAndConfirmation: {
    date: 'Jan 6',
    registerUrl: 'https://christcentraleastbay.churchcenter.com/registrations/events/4011051',
  },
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

/**
 * Where the church came from: the first sentence of `story`. It is kept in
 * pieces because the About page links the parent church's short name
 * (`links.christCentralSF`) and its meta description stops after the parent
 * church. Every place that tells the origin builds it from these.
 */
export const origin = {
  lead: 'Christ Central East Bay was commissioned in 2026 as a church plant of',
  /** The parent church, "Christ Central Presbyterian Church": the part that is linked, and the rest of its name. */
  parentChurch: 'Christ Central',
  parentChurchSuffix: 'Presbyterian Church',
  presbytery: 'and the North America Presbytery West (KAPC).',
} as const;
/** The origin as one sentence, and the shorter one that names only the parent church. */
const storyOrigin = `${origin.lead} ${origin.parentChurch} ${origin.parentChurchSuffix} ${origin.presbytery}`;
export const storyOriginShort = `${origin.lead} ${origin.parentChurch} ${origin.parentChurchSuffix}.`;
/** The second sentence of `story`, which the About page shows on its own. */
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

/**
 * The roles, and the pastors, are in the church's own order: leave it unless asked.
 * Every other list of people is alphabetical by first name, then last name.
 */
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

/**
 * The ambient Sunday clips in public/media/ (see Video.astro): where each one
 * is, and the caption that names it for screen readers and on its pause
 * button. A clip has the same caption on every page that shows it.
 */
export const clips = {
  welcome: { base: '/media/welcome', label: 'Welcome team greeting visitors' },
  worship: { base: '/media/worship', label: 'Sunday worship' },
  refreshments: { base: '/media/refreshments', label: 'Refreshments before and after service' },
  community: { base: '/media/community', label: 'Community groups and fellowship' },
} as const;

/**
 * A Sunday in three moments, each with one of the clips: the home page's
 * "Here's what a Sunday looks like" and the Visit page's "What to expect".
 * `text` is the home page's wording; the Visit page adds to the first and
 * has its own for the second (see visit.astro).
 */
export const sundayMoments = [
  {
    id: 'welcome',
    clip: clips.welcome,
    title: 'A warm welcome',
    text: 'From the moment you arrive, our team will be there to welcome you and help you feel at home.',
  },
  {
    id: 'worship',
    clip: clips.worship,
    title: 'Worship together',
    text: 'We sing together and hear from God’s Word. You’re welcome just as you are.',
  },
  {
    id: 'refreshments',
    clip: clips.refreshments,
    title: 'Stay a while',
    text: service.refreshmentsNote,
  },
] as const;

/** Where the "Plan your visit" buttons and links lead. */
export const visitHref = '/visit/';

/**
 * The header and footer share these links. The header has a separate
 * "Plan your visit" button for the Visit page.
 */
export const nav = [
  { label: 'About', href: '/about/' },
  { label: 'Ministries', href: '/ministries/' },
  { label: 'Sermons', href: '/sermons/' },
  { label: 'This Week', href: '/this-week/' },
  { label: 'Members', href: '/members/' },
  { label: 'Give', href: '/give' },
] as const;
