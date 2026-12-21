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

/** The church's public "Sunday Worship Service" playlist on YouTube, as YouTube names it in its addresses. */
export const SERMON_PLAYLIST_ID = 'PLVkxP_1Jz5YU';

/**
 * The feed of the church's public "Sunday Worship Service" playlist on YouTube,
 * which holds the service recordings and nothing else. No API key.
 *
 * YouTube puts only the first 15 or so videos of a playlist in its feed, in
 * the playlist's order, which is not the order of the services: so
 * sermonRecordings() below sorts them by the date in the title. The channel's
 * own feed (`channel_id=`) was read before. It holds the channel's 15 or so
 * most recent videos of every kind, so each live stream, VBS video or other
 * upload pushed a sermon recording out of it.
 */
export const SERMON_FEED_URL = `https://www.youtube.com/feeds/videos.xml?playlist_id=${SERMON_PLAYLIST_ID}`;
/** The same playlist as a web page, for visitors. It lists every recording, not only the feed's 15 or so. */
export const SERMON_PLAYLIST_URL = `https://www.youtube.com/playlist?list=${SERMON_PLAYLIST_ID}`;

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

// Sermon recordings are titled "2026-12-06 Sunday Service", or, with the
// sermon's title after a "|", "2026-12-20 Sunday Service | Advent - Sent to
// bring us home". The playlist is meant to hold nothing else, but it is the
// title that decides: a video titled any other way (VBS, festivals, intros)
// does not start with a date and "Sunday Service", and is left out.
//
// A video counts whatever follows "Sunday Service". Only what follows a "|"
// that comes straight after those words is the sermon's title (the last
// group): all of it, so a title with a "|" of its own is kept whole. Anything
// else there, such as "(fixed audio)", is a note about the recording, and
// neither it nor a "|" after it gives a title.
//
// Matched against the title as text() gives it, with character references
// already decoded, so "&#124;" is a "|" and "&amp;" an "&".
const SERMON_TITLE = /^(\d{4})-(\d{2})-(\d{2})\s+Sunday Service(?:\s*\|(.*))?/is;
const VIDEO_ID = /^[\w-]{11}$/;

/**
 * The sermon's title from what follows the "|", with the space around it
 * trimmed and each run of space inside it made one space. '' if there is
 * nothing there to read: nothing at all, or no letter or digit.
 */
function sermonTitleFrom(afterBar = '') {
  const title = afterBar.replace(/\s+/g, ' ').trim();
  return /[\p{L}\p{N}]/u.test(title) ? title : '';
}

export interface SermonRecording {
  /** Checked to be 11 letters, digits, "_" or "-". */
  videoId: string;
  /** The service date from the title, as YYYY-MM-DD. */
  date: string;
  /**
   * The sermon's title, from "… Sunday Service | <title>" in the video's
   * title, or '' if the video's title has none. Plain text as someone typed it
   * on YouTube, with nothing escaped: a page must write it as text, never as
   * HTML.
   */
  sermonTitle: string;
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
 * The sermon recordings in the YouTube playlist feed, newest service first,
 * whatever order the feed gives them in. Empty if the feed has none, or is not
 * a feed at all. Never throws.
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
    // Checked against the video's whole title, which holds the sermon's title that the
    // pages show, its description, which is not shown, and the video ID, which is in every link.
    if (mentionsExcludedName(fullTitle, text(entry, 'media:description'), videoId)) continue;

    // The date that counts is the service date in the title, not the upload
    // time, because recordings are uploaded days later.
    const [, year, month, day, afterBar] = match;
    const date = `${year}-${month}-${day}`;
    const noon = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12));
    // Skip dates that do not exist, such as 2026-02-30, and dates later than tomorrow.
    if (noon.toISOString().slice(0, 10) !== date || date > latestAllowed) continue;

    found.push({
      videoId,
      date,
      sermonTitle: sermonTitleFrom(afterBar),
      published: Date.parse(text(head, 'published')) || 0,
    });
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
