// "Latest announcements" on the home page and the This Week page: the
// graphics from the newest church email, and the list of recent emails that
// stands in for them when there are none. Both come from the public Mailchimp
// campaign archive feed, read once when the site is built.
//
// A build without the feed fails. If the feed cannot be read (after the
// retries in feed.ts, and with no local copy to stand in), or holds no church
// email, readAnnouncements() throws and `astro build` stops, so Cloudflare
// keeps the site it deployed last and no site is deployed with its
// announcements missing. Do not catch the error here or in a page.
//
// The graphics are different. Once the feed has been read, nothing about them
// can fail a build:
//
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
//
// The imports have their extensions written out so that Node can load this
// file as it is for the tests (test/announcements.test.mjs).
import { prepareImage } from './announcement-images.ts';
import { mentionsExcludedName } from './excluded-name.mjs';
import { fetchFeed } from './feed.ts';
import { ANNOUNCEMENT_FEED_URL, churchEmails, type ChurchEmail } from './feed-rules.ts';
import { findAnnouncementGraphics } from './newsletter.ts';
import { service } from './site.ts';
import { text } from './xml.ts';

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
  /** The most recent emails, newest first, and never empty: a build with none fails (see readAnnouncements). */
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

/** What reads over the network. The tests pass their own. */
export interface Readers {
  readFeed?: typeof fetchFeed;
  prepare?: typeof prepareImage;
}

/**
 * The newest email's graphics with the site's own copies of their images, and
 * those copies' files. Throws if there are none to show; the caller lists the
 * recent emails instead.
 */
async function loadGraphics(newest: ChurchEmail, dateLabel: string, { readFeed = fetchFeed, prepare = prepareImage }: Readers) {
  // The feed normally carries the email. Its web page has the same HTML, if the feed ever stops.
  const html = emailHtml(newest.item) || (await readFeed(newest.href, 'announcements'));
  // A graphic is left out if anything the email says about it (its alt text, link, or the text under it) mentions the excluded name.
  const found = findAnnouncementGraphics(html).filter((graphic) => !mentionsExcludedName(graphic.context));
  if (found.length === 0) throw new Error('no announcement graphics found in the newest email');

  // All at once: there are at most ten. One that fails is left out.
  const prepared = await Promise.all(
    found.map(async (graphic) => {
      try {
        return { ...graphic, image: await prepare(graphic.src, 'announcements') };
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

const STOPS = 'The build stops here, so that a site with no announcements is not deployed over one that has them.';

/**
 * Reads the feed, and the newest email's graphics. Rejects, which fails the
 * build, if the feed cannot be read or has no church email in it. Graphics
 * that are missing or cannot be prepared do not: the result then has none.
 * `readers` is for the tests.
 */
export async function readAnnouncements(readers: Readers = {}): Promise<Announcements & { files: Map<string, Buffer> }> {
  const { readFeed = fetchFeed } = readers;
  let xml: string;
  try {
    xml = await readFeed(ANNOUNCEMENT_FEED_URL, 'announcements');
  } catch (err) {
    throw new Error(
      `[announcements] The Mailchimp archive feed could not be read (${err}). ${STOPS} Build again once ${ANNOUNCEMENT_FEED_URL} answers.`,
      { cause: err },
    );
  }
  const items = churchEmails(xml);
  if (items.length === 0) {
    throw new Error(
      `[announcements] The Mailchimp archive feed was read, but nothing in it counts as a church email (see churchEmails in src/data/feed-rules.ts). ${STOPS}`,
    );
  }

  const recent = items.slice(0, RECENT_LIMIT).map(({ title, href, date }) => ({
    title: title === 'Christ Central East Bay Weekly Newsletter!' ? 'Weekly Newsletter' : title,
    href,
    datetime: date.toISOString(),
    dateLabel: dateFormatter.format(date),
  }));
  try {
    return { recent, ...(await loadGraphics(items[0], recent[0].dateLabel, readers)) };
  } catch (err) {
    console.warn(`[announcements] No graphics to show; listing the recent emails instead (${err}).`);
    return { recent, graphics: [], files: new Map() };
  }
}

// Read once per build, however many pages ask: the home page, the This Week page and the route
// that publishes the image files share the result, so every page shows the same announcements.
let loaded: ReturnType<typeof readAnnouncements> | undefined;

/** The recent emails and the newest one's graphics. Rejects, which fails the build, if the feed is unavailable (see readAnnouncements). */
export function getAnnouncements(): Promise<Announcements> {
  return (loaded ??= readAnnouncements());
}

/** The image files behind the graphics' `src` and `srcset`: file name and contents. Rejects as getAnnouncements does. */
export async function getAnnouncementImageFiles(): Promise<Map<string, Buffer>> {
  return (await (loaded ??= readAnnouncements())).files;
}
