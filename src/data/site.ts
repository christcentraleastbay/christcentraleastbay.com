/**
 * Single source of truth for site content sourced from the church's content
 * doc. Edit here (not in page files) when service times, staff, ministries,
 * or contact details change.
 */

const serviceTimeZone = 'America/Los_Angeles';
const serviceStartTime = new Date('1970-01-04T10:00:00-08:00');
const serviceEndTime = new Date('1970-01-04T11:30:00-08:00');
const recommendedArrivalTime = new Date(serviceStartTime.getTime() - 15 * 60 * 1000);
const timeFormatter = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: serviceTimeZone,
});
// 24-hour "HH:MM" for machine-readable schedules (schema.org openingHours, Event).
const isoTimeFormatter = new Intl.DateTimeFormat('en-US', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: serviceTimeZone,
});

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
  description:
    'Christ Central East Bay is a Christ-centered church community in Berkeley, CA. Join us Sundays at 10am — kids programs available.',
} as const;

export const service = {
  day: 'Sunday',
  timeZone: serviceTimeZone,
  time: timeFormatter.format(serviceStartTime),
  endTime: timeFormatter.format(serviceEndTime),
  isoStartTime: isoTimeFormatter.format(serviceStartTime),
  isoEndTime: isoTimeFormatter.format(serviceEndTime),
  recommendedArrivalTime: timeFormatter.format(recommendedArrivalTime),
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

/**
 * Dated changes to the Sunday schedule, for the dated services listed in the
 * structured data. Each entry applies from its date (a Sunday, "YYYY-MM-DD")
 * until a later entry; dates before the first entry use `service` above.
 * Times are local "HH:MM" (Pacific). The page text still comes from `service`.
 */
export const sundayScheduleChanges: ReadonlyArray<{
  from: string;
  services: ReadonlyArray<{ label: string; start: string; end: string; kids: boolean }>;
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
  return (
    change?.services ?? [
      { label: 'Worship Service', start: service.isoStartTime, end: service.isoEndTime, kids: true },
    ]
  );
}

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
