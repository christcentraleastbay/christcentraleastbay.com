// "Latest announcements" on the home page and the This Week page: the
// graphics from the newest church email, with that email's title, date and
// link. Both come from the public Mailchimp campaign archive feed, read once
// when the site is built.
//
// A build without the feed, or without the newest email's graphics, fails.
// readAnnouncements() throws and `astro build` stops, so Cloudflare keeps the
// site it deployed last and no site is deployed with its announcements, or
// its carousel of them, missing. Do not catch the error here or in a page.
// It throws if:
//
//   - the feed cannot be read (after the retries in feed.ts, and with no
//     local copy to stand in), or holds no church email;
//   - the newest email has no announcement graphics to show: none under its
//     "Announcements" heading (see newsletter.ts), or every one of them left
//     out for mentioning the excluded name;
//   - the feed does not carry the newest email and its web page cannot be
//     read;
//   - any one of the graphics cannot be downloaded or prepared (see
//     prepareImage in announcement-images.ts). A graphic is never dropped so
//     that the others can be shown.
//
// The one graphic that is left out without failing anything is one that
// mentions the excluded name: that is a rule, not a failure.
//
// THE REBUILD WORKER DEPENDS ON THIS FILE (workers/monthly-rebuild/). Every
// hour it picks the newest email and looks for that email's link in the live
// home page. So `recent[0].href` must be on every page that is built (see
// LatestAnnouncements.astro).
// Which emails count, and their order, is decided by churchEmails() in
// feed-rules.ts, which the Worker uses too.
//
// The imports have their extensions written out so that Node can load this
// file as it is for the tests (test/announcements.test.mjs).
import { prepareImage, type PreparedImage } from './announcement-images.ts';
import { mentionsExcludedName } from './excluded-name.mjs';
import { fetchFeed } from './feed.ts';
import { ANNOUNCEMENT_FEED_URL, churchEmails, type ChurchEmail } from './feed-rules.ts';
import { findAnnouncementGraphics } from './newsletter.ts';
import { service } from './site.ts';
import { text } from './xml.ts';

export { ANNOUNCEMENTS_ARCHIVE_URL } from './feed-rules.ts';

/** How many emails are kept, newest first. The pages show `recent[0]`. The rest are for the list in LatestAnnouncements.astro, which no build reaches while a build without graphics fails. */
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
  /** The announcement graphics in `recent[0]`, all of them (but see the excluded name), and never empty: a build without them fails (see readAnnouncements). */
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

const STOPS = 'The build stops here, so that a site with no announcements is not deployed over one that has them.';
const GRAPHICS_STOP = 'The build stops here, so that a site without the announcement graphics is not deployed over one that has them.';

/**
 * The newest email's graphics with the site's own copies of their images, and
 * those copies' files. It is every graphic or an error: it throws, which
 * fails the build, if the email has no graphics to show, if its HTML cannot
 * be read, or if any one of the graphics cannot be downloaded or prepared.
 */
async function loadGraphics(newest: ChurchEmail, dateLabel: string, { readFeed = fetchFeed, prepare = prepareImage }: Readers) {
  // The feed normally carries the email. Its web page has the same HTML, if the feed ever stops.
  let html = emailHtml(newest.item);
  if (!html) {
    try {
      html = await readFeed(newest.href, 'announcements');
    } catch (err) {
      throw new Error(
        `[announcements] The feed does not carry the newest church email, and its web page could not be read (${err}). ${GRAPHICS_STOP} Build again once ${newest.href} answers.`,
        { cause: err },
      );
    }
  }
  const all = findAnnouncementGraphics(html);
  // A graphic is left out if anything the email says about it (its alt text, link, or the text under it) mentions the excluded name.
  const found = all.filter((graphic) => !mentionsExcludedName(graphic.context));
  if (found.length === 0) {
    const why =
      all.length === 0
        ? 'has no announcement graphics: no picture under an “Announcements” heading (the rules are at the top of src/data/newsletter.ts)'
        : `has no announcement graphics that can be shown: ${all.length === 1 ? 'the only one mentions' : `all ${all.length} mention`} the excluded name (see src/data/excluded-name.mjs)`;
    throw new Error(
      `[announcements] The newest church email (${newest.href}) ${why}. ${GRAPHICS_STOP} Every build fails until the newest church email has one.`,
    );
  }

  // All at once: there are at most ten. Every one is waited for, so that the error names each graphic that failed.
  const results = await Promise.allSettled(found.map((graphic) => prepare(graphic.src, 'announcements')));
  const images: PreparedImage[] = [];
  const failed: { src: string; reason: unknown }[] = [];
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') images.push(result.value);
    else failed.push({ src: found[i].src, reason: result.reason });
  });
  if (failed.length > 0) {
    throw new Error(
      `[announcements] ${failed.length} of the ${found.length} announcement graphics in the newest church email (${newest.href}) could not be downloaded or prepared: ${failed
        .map(({ src, reason }) => `${src} (${reason})`)
        .join('; ')}. ${GRAPHICS_STOP} No graphic is left out so that the others can be shown.`,
      { cause: failed.length === 1 ? failed[0].reason : new AggregateError(failed.map(({ reason }) => reason)) },
    );
  }

  // Nothing failed, so `images` has one for each of `found`, in the same order.
  const alts = altTexts(found, dateLabel);
  const files = new Map<string, Buffer>();
  const graphics = found.map(({ href }, i): AnnouncementGraphic => {
    const image = images[i];
    for (const [name, data] of image.files) files.set(name, data);
    return { alt: alts[i], href, src: image.src, srcset: image.srcset, width: image.width, height: image.height };
  });
  return { graphics, files };
}

/**
 * Reads the feed, and the newest email's graphics. Rejects, which fails the
 * build, if the feed cannot be read or has no church email in it, and also if
 * the newest email has no announcement graphics or any one of them cannot be
 * downloaded or prepared (see loadGraphics). It never resolves with an empty
 * `recent` or an empty `graphics`. `readers` is for the tests.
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
  // Not caught: a failure here fails the build, as the feed's does.
  return { recent, ...(await loadGraphics(items[0], recent[0].dateLabel, readers)) };
}

// Read once per build, however many pages ask: the home page, the This Week page and the route
// that publishes the image files share the result, so every page shows the same announcements.
let loaded: ReturnType<typeof readAnnouncements> | undefined;

/** The recent emails and the newest one's graphics. Rejects, which fails the build, if the feed or any of the graphics is unavailable (see readAnnouncements). */
export function getAnnouncements(): Promise<Announcements> {
  return (loaded ??= readAnnouncements());
}

/** The image files behind the graphics' `src` and `srcset`: file name and contents. Rejects as getAnnouncements does. */
export async function getAnnouncementImageFiles(): Promise<Map<string, Buffer>> {
  return (await (loaded ??= readAnnouncements())).files;
}
