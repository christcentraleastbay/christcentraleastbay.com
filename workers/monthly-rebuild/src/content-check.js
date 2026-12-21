// The hourly content check: is the newest sermon recording or the newest
// announcement missing from the live home page?
//
// The site picks both when it is built. The rules for that (which videos and
// emails count, and which is the newest) are in src/data/feed-rules.ts at the
// root of the repository, with the feeds' addresses. The site and this Worker
// both import that file, so the Worker asks for a rebuild only for an item
// the build would actually show. Wrangler bundles it into the Worker along
// with the two small files it uses (xml.ts and excluded-name.mjs).

import {
  ANNOUNCEMENT_FEED_URL,
  SERMON_FEED_URL,
  churchEmails,
  sermonRecordings,
} from "../../../src/data/feed-rules.ts";
import { decodeEntities } from "../../../src/data/xml.ts";

export { ANNOUNCEMENT_FEED_URL, SERMON_FEED_URL };
export const SITE_URL = "https://www.christcentraleastbay.com/";

// Each attempt at a read has 10 seconds, which also covers reading the body.
const TIMEOUT_MS = 10000;

// A read that fails, or that brings back something other than what was asked
// for, is tried again within the same run: after 10 seconds, then 30 seconds,
// then 2 minutes. YouTube's feed in particular fails now and then for a
// moment, and without this a new sermon would wait for the next hour's run.
// With the timeouts that is at most about 3 and a half minutes for the feeds
// and the same again for the live page, well inside the 15 minutes a cron run
// may take; the waiting uses no CPU time. After the last try the read is given
// up until the next hourly run.
//
// Trying a read again cannot cause a rebuild by itself. The decision is made
// once per run, after the reads, by the same rules whether or not anything
// was retried, so a run still calls the deploy hook at most once.
//
// `wait` is here so the tests can replace it and not really wait.
export const retry = {
  delaysMs: [10 * 1000, 30 * 1000, 120 * 1000],
  /** @param {number} ms */
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

// The loop guard. A rebuild does not always put the missing item on the site:
// the build can fail, or the site can leave the item out for a reason this
// file does not reproduce. The check would then ask for a rebuild every hour
// for ever. So a missing item gets a rebuild only
//   - while it is new: its time in the feed is less than 3 hours old, or
//   - on the retry runs, in the hours 00, 06, 12 and 18 UTC.
// That is at most 3 rebuilds in an item's first hours and 4 a day after
// that, for as long as it stays missing. (The numbers assume the check runs
// once an hour.) The cost is that an item whose feed time is already old
// when it first becomes the newest (a video retitled later, say) can wait up
// to 6 hours.
//
// Nothing is stored between runs. A cooldown kept in the Cache API was the
// other choice, and was not used: that cache is separate in every data
// center, Cloudflare runs cron triggers wherever it has room, and its
// documentation does not say the cache works at all for a Worker with no
// route. A cooldown that may not be there on the next run is no limit. This
// rule depends only on the clock and the feed, so it holds wherever the
// Worker runs.
const NEW_ITEM_MS = 3 * 60 * 60 * 1000;
const RETRY_EVERY_HOURS = 6;

const HOUR_MS = 60 * 60 * 1000;

/**
 * Whether a cron expression is a content check: one that repeats through the
 * day, that is, has "*" in its hour field. A cron that names a fixed hour is
 * an unconditional rebuild.
 *
 * @param {string} cron
 */
export function isContentCheckCron(cron) {
  return cron.trim().split(/\s+/)[1]?.includes("*") ?? false;
}

// --- The newest of each, by the site's own rules (src/data/feed-rules.ts) ---

/**
 * The sermon recording the site would show, or null if the feed has none.
 * Its `sermonTitle` (what follows "Sunday Service |" in the video's title, or
 * "") is for the site's pages; nothing here reads or logs it.
 *
 * @param {string} xml The YouTube playlist feed.
 * @param {Date} now
 * @returns {{ videoId: string, date: string, sermonTitle: string, published: number } | null}
 */
export function newestSermon(xml, now) {
  return sermonRecordings(xml, now)[0] ?? null;
}

/**
 * The announcement the site would list first, or null if the feed has none.
 *
 * @param {string} xml The Mailchimp campaign archive feed.
 * @returns {{ href: string, published: number } | null}
 */
export function newestAnnouncement(xml) {
  const newest = churchEmails(xml)[0];
  return newest ? { href: newest.href, published: newest.date.getTime() } : null;
}

// --- Is it on the live page? ---

// The page's HTML writes "&" in a link as "&amp;" or "&#38;" and so on, so
// the page is decoded (decodeEntities() in src/data/xml.ts) before a link is
// looked for in it.

/** Whether the page mentions this video ID as a whole ID, not as part of a longer one. */
export function pageHasVideoId(html, videoId) {
  // newestSermon() only returns IDs made of letters, digits, "_" and "-".
  return new RegExp(`(?<![\\w-])${videoId}(?![\\w-])`).test(html);
}

/** Whether the page holds this link as a whole link, not as the start of a longer one. */
export function pageHasLink(html, href) {
  const page = decodeEntities(html);
  for (let at = page.indexOf(href); at !== -1; at = page.indexOf(href, at + 1)) {
    const next = page[at + href.length];
    if (next === undefined || /["'\s<>]/.test(next)) return true;
  }
  return false;
}

// --- Reading the feeds and the live page ---

/** Thrown for a body that was read but is not what was asked for. The message goes in the log. */
class Unusable extends Error {}

/**
 * Reads one address and hands its body to `use`, trying again after a pause
 * (see `retry` above) when the read fails or `use` throws. Returns what `use`
 * returned, or null, after a log line, once the tries are used up. Never throws.
 *
 * @template T
 * @param {string} label For the log.
 * @param {(attempt: number) => string} address The address for each attempt, counted from 1.
 * @param {(body: string) => T} use Takes what the check needs from the body, or throws Unusable.
 * @param {RequestInit} [init]
 * @returns {Promise<T | null>}
 */
async function read(label, address, use, init = {}) {
  for (let attempt = 1; ; attempt++) {
    let problem;
    try {
      const res = await fetch(address(attempt), { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return use(await res.text());
    } catch (err) {
      problem = err instanceof Unusable ? err.message : `could not be read (${err})`;
    }
    const delay = retry.delaysMs[attempt - 1];
    if (delay === undefined) {
      console.log(`${label}: ${problem}${attempt > 1 ? `, after ${attempt} tries` : ""}`);
      return null;
    }
    console.log(`${label}: ${problem}; trying again in ${delay / 1000} s`);
    await retry.wait(delay);
  }
}

/**
 * The newest item in a feed, or null if the feed could not be read or has
 * none. An error page sent with status 200, and a feed that was cut off, lack
 * the feed's closing tag: they are read again like any failed read, and never
 * searched for items. A whole feed with nothing usable in it is read again too.
 *
 * @template T
 * @param {string} label
 * @param {string} url
 * @param {string} closingTag
 * @param {(xml: string) => T | null} newest
 * @param {string} kind What the feed should hold, for the log.
 */
function readNewest(label, url, closingTag, newest, kind) {
  return read(label, () => url, (xml) => {
    if (!xml.includes(closingTag)) throw new Unusable("the response is not the complete feed");
    const item = newest(xml);
    if (!item) throw new Unusable(`no usable ${kind}`);
    return item;
  });
}

/** The live home page's HTML, or null if it could not be read. */
function readLivePage(now) {
  // HTML is not kept in Cloudflare's cache by default, and the site sends it
  // with "max-age=0, must-revalidate". "no-store" and a query string that is
  // new on every run and every try make sure of a current copy even if a
  // cache rule is added to the zone one day. The site ignores the query string.
  const address = (attempt) => `${SITE_URL}?rebuild-check=${now.getTime()}${attempt > 1 ? `-${attempt}` : ""}`;
  return read(
    "Live page",
    address,
    (html) => {
      // A cut-off page, or some other page answering at this address, must not
      // look like a home page with everything missing.
      if (!html.includes("</html>") || !html.includes(SITE_URL)) {
        throw new Unusable("the response is not the complete home page");
      }
      return html;
    },
    { cache: "no-store" },
  );
}

// --- The check ---

function age(item, now) {
  const hours = (now.getTime() - item.published) / HOUR_MS;
  if (!item.published) return "feed time unknown";
  if (Math.abs(hours) < 1) return `feed time ${Math.round(hours * 60)} min ago`;
  return hours < 48 ? `feed time ${Math.round(hours)} h ago` : `feed time ${Math.round(hours / 24)} days ago`;
}

/**
 * Reads both feeds, and then the live home page.
 *
 * Returns a short reason when the site should be rebuilt, or null when it
 * should not. A feed or a page that cannot be read never counts as a reason:
 * an item is only missing if its own feed was read and the live page was read
 * and the page does not have it.
 *
 * @param {Date} now
 * @returns {Promise<string | null>}
 */
export async function contentCheck(now) {
  const [sermon, announcement] = await Promise.all([
    readNewest("Sermon feed", SERMON_FEED_URL, "</feed>", (xml) => newestSermon(xml, now), "sermon recording"),
    readNewest("Announcement feed", ANNOUNCEMENT_FEED_URL, "</rss>", newestAnnouncement, "announcement"),
  ]);
  if (!sermon && !announcement) {
    console.log("Decision: no rebuild (neither feed gave an item to check)");
    return null;
  }
  // Read last, so it is as current as it can be when it is compared with the
  // feeds, however long they took.
  const html = await readLivePage(now);

  const items = [];
  if (sermon) {
    items.push({
      ...sermon,
      name: `sermon ${sermon.date} (video ${sermon.videoId})`,
      onPage: html !== null && pageHasVideoId(html, sermon.videoId),
    });
  }
  if (announcement) {
    items.push({
      ...announcement,
      name: `announcement ${announcement.href}`,
      onPage: html !== null && pageHasLink(html, announcement.href),
    });
  }

  if (html === null) {
    for (const item of items) console.log(`Newest ${item.name}, ${age(item, now)}`);
    console.log("Decision: no rebuild (the live page could not be checked)");
    return null;
  }
  for (const item of items) {
    console.log(`Newest ${item.name}, ${age(item, now)}: ${item.onPage ? "on the live site" : "NOT on the live site"}`);
  }

  const missing = items.filter((item) => !item.onPage);
  if (missing.length === 0) {
    const all = items.length === 2 ? "both are" : "the one item that could be checked is";
    console.log(`Decision: no rebuild (${all} on the live site)`);
    return null;
  }

  // The loop guard (see NEW_ITEM_MS above).
  const isNew = missing.some((item) => Math.abs(now.getTime() - item.published) < NEW_ITEM_MS);
  const isRetryRun = now.getUTCHours() % RETRY_EVERY_HOURS === 0;
  const names = missing.map((item) => item.name).join(" and ");
  if (!isNew && !isRetryRun) {
    console.log(
      `Decision: no rebuild this hour (${names} missing, but not new; ` +
        `retries are in the hours 00, 06, 12 and 18 UTC)`,
    );
    return null;
  }
  const reason = `${names} missing${isNew ? "" : ", retry run"}`;
  console.log(`Decision: rebuild (${reason})`);
  return reason;
}
