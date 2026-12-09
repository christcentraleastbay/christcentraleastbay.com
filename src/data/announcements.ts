// The latest church emails for the home page, read from the public Mailchimp
// campaign archive feed when the site is built. If the feed cannot be read,
// getAnnouncements() returns an empty list and the page shows only the
// archive link, so a Mailchimp outage never fails a build.
import { mentionsExcludedName } from './excluded-name.mjs';
import { fetchFeed } from './feed';
import { service } from './site';
import { text } from './xml';

const FEED_URL = 'https://us10.campaign-archive.com/feed?u=047ff9e9e2b1f27e6c0fdcbfd&id=56bf90e0d1';
export const ANNOUNCEMENTS_ARCHIVE_URL =
  'https://us10.campaign-archive.com/home/?u=047ff9e9e2b1f27e6c0fdcbfd&id=56bf90e0d1';

export interface Announcement {
  title: string;
  href: string;
  /** ISO 8601 timestamp for the <time datetime> attribute. */
  datetime: string;
  /** For example "Wednesday, Dec 2", in Pacific time. */
  dateLabel: string;
}

const dateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: service.timeZone,
  weekday: 'long',
  month: 'short',
  day: 'numeric',
});

function parseFeed(xml: string) {
  const items: { title: string; href: string; date: Date }[] = [];
  for (const [, body] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    // Drop the description (the whole email's HTML) so its markup cannot be mistaken for the item's own tags.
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
    // The title and the link are all of the item that reaches the page, so both are checked.
    if (mentionsExcludedName(title, url.href)) continue;
    items.push({ title, href: url.href, date });
  }
  return items.sort((a, b) => b.date.getTime() - a.date.getTime());
}

/** The most recent announcements, newest first. Never throws; returns [] if the feed is still unavailable after one retry. */
export async function getAnnouncements(limit = 4): Promise<Announcement[]> {
  try {
    const items = parseFeed(await fetchFeed(FEED_URL, 'announcements')).slice(0, limit);
    if (items.length === 0) throw new Error('no usable items');
    return items.map(({ title, href, date }) => ({
      title: title === 'Christ Central East Bay Weekly Newsletter!' ? 'Weekly Newsletter' : title,
      href,
      datetime: date.toISOString(),
      dateLabel: dateFormatter.format(date),
    }));
  } catch (err) {
    console.warn(`[announcements] Feed unavailable; showing the archive link only (${err}).`);
    return [];
  }
}
