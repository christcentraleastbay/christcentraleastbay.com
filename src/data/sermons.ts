// The Sunday sermon recordings for the home page and the Sermons page, read
// from the church's public YouTube channel feed when the site is built. If the
// feed cannot be read, or holds no sermon, getRecentSermons() returns an empty
// list and getLatestSermon() null, and the pages show the preaching clip
// instead, so a YouTube outage never fails a build.
//
// The imports have their extensions written out so that Node can load this
// file as it is for the tests (test/sermons.test.mjs).
import { fetchFeed } from './feed.ts';
import { SERMON_FEED_URL, sermonRecordings } from './feed-rules.ts';
import { service } from './site.ts';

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
    };
  });
}

async function readSermons(): Promise<Sermon[]> {
  try {
    const sermons = sermonsInFeed(await fetchFeed(SERMON_FEED_URL, 'sermons'));
    if (sermons.length === 0) throw new Error('no usable entries');
    return sermons;
  } catch (err) {
    console.warn(`[sermons] Feed unavailable; showing the preaching video instead (${err}).`);
    return [];
  }
}

// The feed is read once per build, however many pages ask, so every page shows the same sermons.
let sermons: Promise<Sermon[]> | undefined;

/**
 * The sermon recordings in the feed (the channel's 15 or so most recent videos
 * of every kind), newest first. Never throws; returns [] if the feed is still
 * unavailable after one retry, or has no sermon.
 */
export function getRecentSermons(): Promise<Sermon[]> {
  return (sermons ??= readSermons());
}

/** The most recent sermon recording, or null if there is none to show. Never throws. */
export async function getLatestSermon(): Promise<Sermon | null> {
  return (await getRecentSermons())[0] ?? null;
}
