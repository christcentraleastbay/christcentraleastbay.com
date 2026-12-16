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
// hour it picks the newest email and looks for that email's link in the live
// home page. So `recent[0].href` must be on the page whenever the feed was
// read, whatever became of the graphics (see LatestAnnouncements.astro).
// Which emails count, and their order, is decided by churchEmails() in
// feed-rules.ts, which the Worker uses too.
import { prepareImage } from './announcement-images';
import { mentionsExcludedName } from './excluded-name.mjs';
import { fetchFeed } from './feed';
import { ANNOUNCEMENT_FEED_URL, churchEmails, type ChurchEmail } from './feed-rules.ts';
import { findAnnouncementGraphics } from './newsletter';
import { service } from './site';
import { text } from './xml';

export { ANNOUNCEMENTS_ARCHIVE_URL } from './feed-rules.ts';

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
async function loadGraphics(newest: ChurchEmail, dateLabel: string) {
  // The feed normally carries the email. Its web page has the same HTML, if the feed ever stops.
  const html = emailHtml(newest.item) || (await fetchFeed(newest.href, 'announcements'));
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
  let items: ChurchEmail[];
  try {
    items = churchEmails(await fetchFeed(ANNOUNCEMENT_FEED_URL, 'announcements'));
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
