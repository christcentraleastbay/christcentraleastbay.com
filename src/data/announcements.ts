// The latest church emails for the home page, read from the public Mailchimp
// campaign archive feed when the site is built. If the feed cannot be read,
// getAnnouncements() returns an empty list and the page shows only the
// archive link, so a Mailchimp outage never fails a build.
import { service } from './site';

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

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Text of the first <name> element, with CDATA unwrapped and basic entities decoded. */
function text(xml: string, name: string) {
  const raw = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1] ?? '';
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
      if (code[0] !== '#') return entities[code.toLowerCase()] ?? match;
      const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return point <= 0x10ffff ? String.fromCodePoint(point) : match;
    })
    .trim();
}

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
    if (/thousand\s+oaks\s+baptist\s+church/i.test(title)) continue;
    items.push({ title, href: url.href, date });
  }
  return items.sort((a, b) => b.date.getTime() - a.date.getTime());
}

/** The most recent announcements, newest first. Never throws; returns [] if the feed is unavailable. */
export async function getAnnouncements(limit = 4): Promise<Announcement[]> {
  try {
    const res = await fetch(FEED_URL, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const items = parseFeed(await res.text()).slice(0, limit);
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
