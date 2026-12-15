import { mentionsExcludedName } from './excluded-name.mjs';
import { fetchFeed } from './feed';
import { isWeeklyNewsletter } from './weekly-newsletter.mjs';
import { text } from './xml';

const FEED_URL = 'https://us10.campaign-archive.com/feed?u=047ff9e9e2b1f27e6c0fdcbfd&id=56bf90e0d1';
export const ANNOUNCEMENTS_ARCHIVE_URL =
  'https://us10.campaign-archive.com/home/?u=047ff9e9e2b1f27e6c0fdcbfd&id=56bf90e0d1';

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

/** The newest weekly issue in the public archive, or undefined for archive fallback. */
export async function getLatestWeeklyNewsletter() {
  try {
    return parseFeed(await fetchFeed(FEED_URL, 'announcements')).find(({ title }) => isWeeklyNewsletter(title));
  } catch (err) {
    console.warn(`[announcements] Feed unavailable; linking to the archive (${err}).`);
  }
}
