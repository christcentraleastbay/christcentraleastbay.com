// "Latest announcements" on the home page and the This Week page: the
// graphics from the newest church email, and the list of recent emails that
// stands in for them when there are none. Both come from the public Mailchimp
// campaign archive feed, read once when the site is built.
//
// Nothing here can fail a build. Each step that can go wrong has a fallback:
//
//   - The feed cannot be read: no emails and no graphics, and the pages show
//     only the archive link.
//   - The newest email has no announcement graphics, or none of them could be
//     downloaded and prepared: no graphics, and the pages list the recent
//     emails.
//   - One graphic fails: it is left out and the others are shown.
//
// THE REBUILD WORKER DEPENDS ON THIS FILE (workers/monthly-rebuild/). Every
// hour it picks the newest email exactly as parseFeed() does and looks for
// that email's link in the live home page. So `recent[0].href` must be on the
// page whenever the feed was read, whatever became of the graphics (see
// LatestAnnouncements.astro), and a change to how parseFeed() chooses or
// orders emails has to be made in the Worker's content-check.js too.
import { prepareImage } from './announcement-images';
import { mentionsExcludedName } from './excluded-name.mjs';
import { fetchFeed } from './feed';
import { findAnnouncementGraphics } from './newsletter';
import { service } from './site';
import { text } from './xml';

const FEED_URL = 'https://us10.campaign-archive.com/feed?u=047ff9e9e2b1f27e6c0fdcbfd&id=56bf90e0d1';
export const ANNOUNCEMENTS_ARCHIVE_URL =
  'https://us10.campaign-archive.com/home/?u=047ff9e9e2b1f27e6c0fdcbfd&id=56bf90e0d1';

/** How many emails are kept for the fallback list. The This Week page lists them all; the home page the first 4 (see LatestAnnouncements.astro). */
const RECENT_LIMIT = 6;

export interface Announcement {
  title: string;
  href: string;
  /** ISO 8601 timestamp for the <time datetime> attribute. */
  datetime: string;
  /** For example "Wednesday, Dec 2", in Pacific time. */
  dateLabel: string;
}

export interface AnnouncementGraphic {
  alt: string;
  /** Where the graphic links to in the email (a sign-up form, say), if anywhere. */
  href?: string;
  /** The widest of the site's own copies of the image. */
  src: string;
  srcset: string;
  /** Size of the widest copy in pixels. */
  width: number;
  height: number;
}

export interface Announcements {
  /** The most recent emails, newest first. Empty if the feed could not be read. */
  recent: Announcement[];
  /** The announcement graphics in `recent[0]`. Empty if it has none or they could not be prepared. */
  graphics: AnnouncementGraphic[];
}

interface FeedItem {
  title: string;
  href: string;
  date: Date;
  /** The email's whole HTML, which the feed carries with each item; '' if this one has none. */
  emailHtml: string;
}

const dateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: service.timeZone,
  weekday: 'long',
  month: 'short',
  day: 'numeric',
});

/** The email inside a feed item. The feed has it twice, as <content:encoded> and as <description>. */
function emailHtml(item: string) {
  for (const name of ['content:encoded', 'description']) {
    const raw = item.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1].trim();
    if (!raw) continue;
    // Mailchimp wraps it in CDATA, which holds the HTML as written. Without CDATA it would be entity-encoded.
    return raw.match(/^<!\[CDATA\[([\s\S]*)\]\]>$/)?.[1] ?? text(item, name);
  }
  return '';
}

function parseFeed(xml: string) {
  const items: FeedItem[] = [];
  for (const [, body] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    // Drop the description (the whole email's HTML) so its markup cannot be mistaken for the item's own tags.
    // The Worker reads the item's title, link and date in exactly this way; keep the two the same.
    const item = body.replace(/<description>[\s\S]*?<\/description>/, '');
    const title = text(item, 'title');
    const date = new Date(text(item, 'pubDate'));
    let url: URL;
    try {
      url = new URL(text(item, 'link'));
    } catch {
      continue;
    }
    // Only link to Mailchimp's own web versions, whatever the feed says.
    const trusted = url.protocol === 'https:' && /(^|\.)mailchi\.mp$/.test(url.hostname);
    if (!title || !trusted || Number.isNaN(date.getTime())) continue;
    // The title and the link are all of the item that reaches the page as they are, so both are checked.
    // What is taken from the email itself is checked graphic by graphic in loadGraphics().
    if (mentionsExcludedName(title, url.href)) continue;
    items.push({ title, href: url.href, date, emailHtml: emailHtml(body) });
  }
  return items.sort((a, b) => b.date.getTime() - a.date.getTime());
}

/**
 * Alt text for each graphic. The email's own is best, but the church's emails
 * leave it empty, so the next choice is the opening of the paragraph the email
 * puts under the graphic, and the last is the graphic's place in the
 * newsletter. Graphics that share a paragraph are numbered, so that no two
 * slides (or links) have the same name.
 */
function altTexts(graphics: { alt: string; caption: string }[], dateLabel: string) {
  return graphics.map(({ alt, caption }, i) => {
    if (alt) return alt;
    if (!caption) return `Announcement graphic ${i + 1} of ${graphics.length} from the ${dateLabel} newsletter`;
    const sharing = graphics.filter((other) => !other.alt && other.caption === caption);
    if (sharing.length === 1) return caption;
    return `${caption} (graphic ${sharing.indexOf(graphics[i]) + 1} of ${sharing.length})`;
  });
}

/** The newest email's graphics with the site's own copies of their images, and those copies' files. */
async function loadGraphics(newest: FeedItem, dateLabel: string) {
  // The feed normally carries the email. Its web page has the same HTML, if the feed ever stops.
  const html = newest.emailHtml || (await fetchFeed(newest.href, 'announcements'));
  // A graphic is left out if anything the email says about it (its alt text, link, or the text under it) mentions the excluded name.
  const found = findAnnouncementGraphics(html).filter((graphic) => !mentionsExcludedName(graphic.context));
  if (found.length === 0) throw new Error('no announcement graphics found in the newest email');

  // All at once: there are at most ten. One that fails is left out.
  const prepared = await Promise.all(
    found.map(async (graphic) => {
      try {
        return { ...graphic, image: await prepareImage(graphic.src, 'announcements') };
      } catch (err) {
        console.warn(`[announcements] Leaving out the graphic ${graphic.src} (${err}).`);
        return null;
      }
    }),
  );
  const usable = prepared.filter((graphic) => graphic !== null);
  if (usable.length === 0) throw new Error('none of the newest email’s graphics could be prepared');

  const alts = altTexts(usable, dateLabel);
  const files = new Map<string, Buffer>();
  const graphics = usable.map(({ href, image }, i): AnnouncementGraphic => {
    for (const [name, data] of image.files) files.set(name, data);
    return { alt: alts[i], href, src: image.src, srcset: image.srcset, width: image.width, height: image.height };
  });
  return { graphics, files };
}

async function load(): Promise<Announcements & { files: Map<string, Buffer> }> {
  let items: FeedItem[];
  try {
    items = parseFeed(await fetchFeed(FEED_URL, 'announcements'));
    if (items.length === 0) throw new Error('no usable items');
  } catch (err) {
    console.warn(`[announcements] Feed unavailable; showing the archive link only (${err}).`);
    return { recent: [], graphics: [], files: new Map() };
  }

  const recent = items.slice(0, RECENT_LIMIT).map(({ title, href, date }) => ({
    title: title === 'Christ Central East Bay Weekly Newsletter!' ? 'Weekly Newsletter' : title,
    href,
    datetime: date.toISOString(),
    dateLabel: dateFormatter.format(date),
  }));
  try {
    return { recent, ...(await loadGraphics(items[0], recent[0].dateLabel)) };
  } catch (err) {
    console.warn(`[announcements] No graphics to show; listing the recent emails instead (${err}).`);
    return { recent, graphics: [], files: new Map() };
  }
}

// Read once per build, however many pages ask: the home page, the This Week page and the route
// that publishes the image files share the result, so every page shows the same announcements.
let loaded: ReturnType<typeof load> | undefined;

/** The recent emails and the newest one's graphics. Never throws. */
export function getAnnouncements(): Promise<Announcements> {
  return (loaded ??= load());
}

/** The image files behind the graphics' `src` and `srcset`: file name and contents. Never throws. */
export async function getAnnouncementImageFiles(): Promise<Map<string, Buffer>> {
  return (await (loaded ??= load())).files;
}
