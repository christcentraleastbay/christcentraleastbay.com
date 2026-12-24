// The Sunday sermon recordings for the home page and the Sermons page, read
// from the feed of the church's public "Sunday Worship Service" playlist on
// YouTube when the site is built.
//
// A build without the sermons fails. If the feed cannot be read (after the
// retries in feed.ts, and with no local copy to stand in), or holds no sermon,
// readSermons() throws and `astro build` stops, so Cloudflare keeps the site it
// deployed last. It used to return an empty list instead, and a build during a
// YouTube outage then deployed the home page and the Sermons page with no
// sermons on them. Do not catch the error here or in a page.
//
// The imports have their extensions written out so that Node can load this
// file as it is for the tests (test/sermons.test.mjs).
import { fetchFeed } from './feed.ts';
import { SERMON_FEED_URL, sermonRecordings } from './feed-rules.ts';
import { service } from './site.ts';

export { SERMON_PLAYLIST_URL } from './feed-rules.ts';

// The title of a recording whose video names no sermon: "2026-12-06 Sunday Service".
const CARD_TITLE = 'Sunday Service';

export interface Sermon {
  /**
   * The sermon's title where the video's title gives one after a "|"
   * ("2026-12-20 Sunday Service | Advent - Sent to bring us home"), and
   * "Sunday Service" where it does not. Nothing else of the video's title is
   * shown. Text from YouTube, not HTML: write it with {…}, which Astro
   * escapes, never with set:html.
   */
  title: string;
  /** The service date from the title, as YYYY-MM-DD, for the <time datetime> attribute. */
  date: string;
  /** For example "Sunday, Dec 6, 2026". */
  dateLabel: string;
  /** For example "Dec 6". */
  shortDateLabel: string;
  watchUrl: string;
  /** Privacy-enhanced player URL, without query parameters. */
  embedUrl: string;
  /** 480×360 thumbnail, which YouTube makes for every video; a 16:9 video is letterboxed in it. */
  thumbnailUrl: string;
  /** 1280×720 thumbnail, which YouTube makes for most videos but not all. Where there is none, this address answers with a 120×90 placeholder. */
  largeThumbnailUrl: string;
}

const dateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: service.timeZone,
  weekday: 'long',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
const shortDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: service.timeZone,
  month: 'short',
  day: 'numeric',
});

/**
 * The feed's sermon recordings as the pages show them, newest service first.
 * Which videos count, and their order, is decided by sermonRecordings() in
 * feed-rules.ts, which the rebuild Worker uses too.
 */
export function sermonsInFeed(xml: string, now = new Date()): Sermon[] {
  return sermonRecordings(xml, now).map(({ videoId, date, sermonTitle }) => {
    // The date shown is the service date in the title. It is a calendar date with
    // no time, so it is placed at noon UTC, which is the same day in Pacific time.
    const noon = new Date(`${date}T12:00:00Z`);
    return {
      title: sermonTitle || CARD_TITLE,
      date,
      dateLabel: dateFormatter.format(noon),
      shortDateLabel: shortDateFormatter.format(noon),
      // Only the checked video ID is taken from the feed for these; the URLs are built here.
      watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      largeThumbnailUrl: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
    };
  });
}

const STOPS = 'The build stops here, so that a site with no sermons is not deployed over one that has them.';

/**
 * Reads the feed: at least one sermon recording, newest first. Rejects, which
 * fails the build, if the feed cannot be read or has no sermon recording in
 * it. `readFeed` is fetchFeed except in the tests.
 */
export async function readSermons(readFeed: typeof fetchFeed = fetchFeed): Promise<Sermon[]> {
  let xml: string;
  try {
    xml = await readFeed(SERMON_FEED_URL, 'sermons');
  } catch (err) {
    throw new Error(`[sermons] The YouTube playlist feed could not be read (${err}). ${STOPS} Build again once ${SERMON_FEED_URL} answers.`, {
      cause: err,
    });
  }
  const sermons = sermonsInFeed(xml);
  if (sermons.length === 0) {
    throw new Error(
      `[sermons] The YouTube playlist feed was read, but no video in it counts as a sermon recording (see sermonRecordings in src/data/feed-rules.ts). ${STOPS}`,
    );
  }
  return sermons;
}

// The feed is read once per build, however many pages ask, so every page shows the same sermons.
let sermons: Promise<Sermon[]> | undefined;

/**
 * The sermon recordings in the feed (the first 15 or so videos of the
 * playlist), newest service first, and never empty. Rejects, which fails the
 * build, if the feed is unavailable or has no sermon (see readSermons).
 */
export function getRecentSermons(): Promise<Sermon[]> {
  return (sermons ??= readSermons());
}

/** The most recent sermon recording. Rejects as getRecentSermons does. */
export async function getLatestSermon(): Promise<Sermon> {
  return (await getRecentSermons())[0];
}
