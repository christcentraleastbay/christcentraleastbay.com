// The Sunday sermon recordings for the home page and the Sermons page, read
// from the church's public YouTube channel feed when the site is built. If the
// feed cannot be read, or holds no sermon, getRecentSermons() returns an empty
// list and getLatestSermon() null, and the pages show the preaching clip
// instead, so a YouTube outage never fails a build.
import { mentionsExcludedName } from './excluded-name.mjs';
import { fetchFeed } from './feed';
import { service } from './site';
import { text } from './xml';

const FEED_URL = 'https://www.youtube.com/feeds/videos.xml?channel_id=UCvhuz5grC86grnTHLpHE11Q';

// Sermon recordings are titled like "2026-12-06 Sunday Service". The channel's
// other videos (VBS, festivals, intros) do not follow this pattern and are left out.
const SERMON_TITLE = /^(\d{4})-(\d{2})-(\d{2})\s+Sunday Service/i;
const VIDEO_ID = /^[\w-]{11}$/;
// The card's title. Whatever follows "Sunday Service" in a video's title is not shown.
const CARD_TITLE = 'Sunday Service';

export interface Sermon {
  /** Always "Sunday Service": the card shows this fixed title, never text from the video's own title. */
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
 * Tomorrow's calendar date in Pacific time, as YYYY-MM-DD. Pacific and not UTC,
 * because UTC is already a day ahead during a Pacific evening, when the weekly
 * rebuild runs.
 */
function tomorrowInPacific() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: service.timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(new Date());
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  // Date.UTC carries a day past the end of a month into the next month.
  return new Date(Date.UTC(part('year'), part('month') - 1, part('day') + 1)).toISOString().slice(0, 10);
}

function parseFeed(xml: string) {
  // A title dated later than tomorrow is a typo, and would otherwise stay on top as the "latest".
  const latestAllowed = tomorrowInPacific();
  const found: { sermon: Sermon; published: number }[] = [];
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

    // The date shown is the service date in the title, not the upload time,
    // because recordings are uploaded days later. It is a calendar date with
    // no time, so it is placed at noon UTC, which is the same day in Pacific time.
    const [, year, month, day] = match;
    const date = `${year}-${month}-${day}`;
    const noon = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12));
    // Skip dates that do not exist, such as 2026-02-30.
    if (noon.toISOString().slice(0, 10) !== date || date > latestAllowed) continue;

    found.push({
      sermon: {
        title: CARD_TITLE,
        date,
        dateLabel: dateFormatter.format(noon),
        shortDateLabel: shortDateFormatter.format(noon),
        // Only the checked video ID is taken from the feed; the URLs are built here.
        watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
        embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
        thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      },
      published: Date.parse(text(head, 'published')) || 0,
    });
  }
  // Newest service first; two recordings of one service are ordered by upload time.
  return found
    .sort((a, b) => b.sermon.date.localeCompare(a.sermon.date) || b.published - a.published)
    .map(({ sermon }) => sermon);
}

async function readSermons(): Promise<Sermon[]> {
  try {
    const sermons = parseFeed(await fetchFeed(FEED_URL, 'sermons'));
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
