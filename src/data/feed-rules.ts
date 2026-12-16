// What the site's build and the rebuild Worker (workers/monthly-rebuild/) have
// to agree on: where the two feeds are, and which of their items count.
//
// The site picks the sermon recordings and the church emails it shows when it
// is built (sermons.ts and announcements.ts). Every hour the Worker picks the
// newest of each and looks for it on the live home page. Both call the two
// functions below, so the Worker asks for a rebuild only for an item the
// build would show. A change to the rules here reaches the site with its next
// build, and the Worker when it is next deployed (npx wrangler deploy in its
// folder).
//
// The Worker bundles this file, and Node loads it as it is for the tests. So
// it must stay free of dependencies and of anything only a build has (`process`,
// the file system, the rest of the site's data), and it imports only the two
// files that keep the same rule, with their extensions written out.
import { mentionsExcludedName } from './excluded-name.mjs';
import { text } from './xml.ts';

/** The church's time zone. `service.timeZone` in site.ts is this constant. */
export const TIME_ZONE = 'America/Los_Angeles';

/** The church's public YouTube channel feed: its 15 or so most recent videos of every kind. No API key. */
export const SERMON_FEED_URL = 'https://www.youtube.com/feeds/videos.xml?channel_id=UCvhuz5grC86grnTHLpHE11Q';

/**
 * The church's Mailchimp account and its audience (the list the emails go
 * to). Mailchimp calls them `u` and `id` in its addresses and its sign-up
 * form; neither is a secret.
 */
export const MAILCHIMP_USER_ID = '047ff9e9e2b1f27e6c0fdcbfd';
export const MAILCHIMP_AUDIENCE_ID = '56bf90e0d1';

const campaignArchive = (page: string) =>
  `https://us10.campaign-archive.com/${page}?u=${MAILCHIMP_USER_ID}&id=${MAILCHIMP_AUDIENCE_ID}`;
/** The public archive of the church's emails as a feed, each item carrying its email in full. */
export const ANNOUNCEMENT_FEED_URL = campaignArchive('feed');
/** The same archive as a web page, for visitors. */
export const ANNOUNCEMENTS_ARCHIVE_URL = campaignArchive('home/');

// --- Sermon recordings ---

// Sermon recordings are titled like "2026-12-06 Sunday Service". The channel's
// other videos (VBS, festivals, intros) do not follow this pattern and are left out.
const SERMON_TITLE = /^(\d{4})-(\d{2})-(\d{2})\s+Sunday Service/i;
const VIDEO_ID = /^[\w-]{11}$/;

export interface SermonRecording {
  /** Checked to be 11 letters, digits, "_" or "-". The only part of the entry that reaches a page. */
  videoId: string;
  /** The service date from the title, as YYYY-MM-DD. */
  date: string;
  /** When the video was uploaded, in milliseconds; 0 if the feed does not say. */
  published: number;
}

/**
 * Tomorrow's calendar date in Pacific time, as YYYY-MM-DD. Pacific and not UTC,
 * because UTC is already a day ahead during a Pacific evening, when the weekly
 * rebuild runs.
 */
function tomorrowInPacific(now: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  // Date.UTC carries a day past the end of a month into the next month.
  return new Date(Date.UTC(part('year'), part('month') - 1, part('day') + 1)).toISOString().slice(0, 10);
}

/**
 * The sermon recordings in the YouTube channel feed, newest service first.
 * Empty if the feed has none, or is not a feed at all. Never throws.
 */
export function sermonRecordings(xml: string, now: Date): SermonRecording[] {
  // A title dated later than tomorrow is a typo, and would otherwise stay on top as the "latest".
  const latestAllowed = tomorrowInPacific(now);
  const found: SermonRecording[] = [];
  for (const [, entry] of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    // The entry's own tags come before <media:group>, which holds the description.
    const head = entry.split('<media:group>')[0];
    const videoId = text(head, 'yt:videoId');
    const fullTitle = text(head, 'title');
    const match = fullTitle.match(SERMON_TITLE);
    if (!match || !VIDEO_ID.test(videoId)) continue;
    // Checked against the video's own title and description, although neither is shown,
    // and the video ID, which is the one part of the entry that reaches the page.
    if (mentionsExcludedName(fullTitle, text(entry, 'media:description'), videoId)) continue;

    // The date that counts is the service date in the title, not the upload
    // time, because recordings are uploaded days later.
    const [, year, month, day] = match;
    const date = `${year}-${month}-${day}`;
    const noon = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12));
    // Skip dates that do not exist, such as 2026-02-30, and dates later than tomorrow.
    if (noon.toISOString().slice(0, 10) !== date || date > latestAllowed) continue;

    found.push({ videoId, date, published: Date.parse(text(head, 'published')) || 0 });
  }
  // Newest service first; two recordings of one service are ordered by upload time.
  return found.sort((a, b) => b.date.localeCompare(a.date) || b.published - a.published);
}

// --- Church emails ---

export interface ChurchEmail {
  title: string;
  /** The email's web version, always an https address at mailchi.mp. */
  href: string;
  /** When the email was sent. */
  date: Date;
  /** The whole feed item as written, which holds the email's HTML (see announcements.ts). */
  item: string;
}

/**
 * The church's emails in the Mailchimp archive feed, newest first. Empty if
 * the feed has none, or is not a feed at all. Never throws.
 */
export function churchEmails(xml: string): ChurchEmail[] {
  const emails: ChurchEmail[] = [];
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    // Read without the description (the whole email's HTML), so its markup cannot be mistaken for the item's own tags.
    const own = item.replace(/<description>[\s\S]*?<\/description>/, '');
    const title = text(own, 'title');
    const date = new Date(text(own, 'pubDate'));
    let url: URL;
    try {
      url = new URL(text(own, 'link'));
    } catch {
      continue;
    }
    // Only link to Mailchimp's own web versions, whatever the feed says.
    const trusted = url.protocol === 'https:' && /(^|\.)mailchi\.mp$/.test(url.hostname);
    if (!title || !trusted || Number.isNaN(date.getTime())) continue;
    // The title and the link are all of the item that reaches the page as they are, so both are checked.
    // What is taken from the email itself is checked graphic by graphic (loadGraphics() in announcements.ts).
    if (mentionsExcludedName(title, url.href)) continue;
    emails.push({ title, href: url.href, date, item });
  }
  return emails.sort((a, b) => b.date.getTime() - a.date.getTime());
}
