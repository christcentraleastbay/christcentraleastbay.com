// The hourly content check: is the newest sermon recording or the newest
// announcement missing from the live home page?
//
// The site picks both when it is built (src/data/sermons.ts and
// src/data/announcements.ts at the repository root). This file picks them the
// same way, so the Worker asks for a rebuild only for an item the build would
// actually show. The two small helpers that can be shared are imported from
// the site's own source. The selection loops cannot be (those files pull in
// the rest of the site's data), so newestSermon() and newestAnnouncement()
// repeat them.
//
// KEEP IN SYNC: when the selection rules in src/data/sermons.ts or
// src/data/announcements.ts change, change them here too. If the two drift
// apart, the worst outcomes are a new item that waits for the weekly rebuild,
// or rebuilds that change nothing, which the loop guard below keeps to a few
// a day.

import { mentionsExcludedName } from "../../../src/data/excluded-name.mjs";
import { isWeeklyNewsletter } from "../../../src/data/weekly-newsletter.mjs";
import { text } from "../../../src/data/xml.ts";

// The same feeds the site reads (FEED_URL in sermons.ts and announcements.ts).
export const SERMON_FEED_URL = "https://www.youtube.com/feeds/videos.xml?channel_id=UCvhuz5grC86grnTHLpHE11Q";
export const ANNOUNCEMENT_FEED_URL = "https://us10.campaign-archive.com/feed?u=047ff9e9e2b1f27e6c0fdcbfd&id=56bf90e0d1";
export const SITE_URL = "https://www.christcentraleastbay.com/";

// service.timeZone in src/data/site.ts.
const TIME_ZONE = "America/Los_Angeles";

// Same as src/data/feed.ts: a failed read is tried once more, and each
// attempt has 10 seconds, which also covers reading the body.
const ATTEMPTS = 2;
const TIMEOUT_MS = 10000;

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

// --- The newest sermon: mirrors parseFeed() in src/data/sermons.ts ---

const SERMON_TITLE = /^(\d{4})-(\d{2})-(\d{2})\s+Sunday Service/i;
const VIDEO_ID = /^[\w-]{11}$/;

/** Tomorrow's calendar date in Pacific time, as YYYY-MM-DD. Mirrors tomorrowInPacific() in sermons.ts. */
function tomorrowInPacific(now) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(now);
  const part = (type) => Number(parts.find((p) => p.type === type)?.value);
  return new Date(Date.UTC(part("year"), part("month") - 1, part("day") + 1)).toISOString().slice(0, 10);
}

/**
 * The sermon recording the site would show, or null if the feed has none.
 *
 * @param {string} xml The YouTube channel feed.
 * @param {Date} now
 * @returns {{ videoId: string, date: string, published: number } | null}
 */
export function newestSermon(xml, now) {
  const latestAllowed = tomorrowInPacific(now);
  const found = [];
  for (const [, entry] of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const head = entry.split("<media:group>")[0];
    const videoId = text(head, "yt:videoId");
    const fullTitle = text(head, "title");
    const match = fullTitle.match(SERMON_TITLE);
    if (!match || !VIDEO_ID.test(videoId)) continue;
    if (mentionsExcludedName(fullTitle, text(entry, "media:description"), videoId)) continue;

    const [, year, month, day] = match;
    const date = `${year}-${month}-${day}`;
    const noon = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12));
    // Dates that do not exist, and dates later than tomorrow, are skipped.
    if (noon.toISOString().slice(0, 10) !== date || date > latestAllowed) continue;

    found.push({ videoId, date, published: Date.parse(text(head, "published")) || 0 });
  }
  // Newest service first; two recordings of one service are ordered by upload time.
  found.sort((a, b) => b.date.localeCompare(a.date) || b.published - a.published);
  return found[0] ?? null;
}

// --- The newest announcement: mirrors parseFeed() in src/data/announcements.ts ---

/**
 * The announcement the site would list first, or null if the feed has none.
 *
 * @param {string} xml The Mailchimp campaign archive feed.
 * @returns {{ href: string, published: number } | null}
 */
export function newestAnnouncement(xml, weeklyOnly = false) {
  const items = [];
  for (const [, body] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    // Drop the description (the whole email's HTML), as the site does.
    const item = body.replace(/<description>[\s\S]*?<\/description>/, "");
    const title = text(item, "title");
    if (weeklyOnly && !isWeeklyNewsletter(title)) continue;
    const date = new Date(text(item, "pubDate"));
    let url;
    try {
      url = new URL(text(item, "link"));
    } catch {
      continue;
    }
    const trusted = url.protocol === "https:" && /(^|\.)mailchi\.mp$/.test(url.hostname);
    if (!title || !trusted || Number.isNaN(date.getTime())) continue;
    if (mentionsExcludedName(title, url.href)) continue;
    items.push({ href: url.href, published: date.getTime() });
  }
  items.sort((a, b) => b.published - a.published);
  return items[0] ?? null;
}

// --- Is it on the live page? ---

// The page's HTML writes "&" in a link as "&amp;" or "&#38;" and so on, so
// the page is decoded before a link is looked for in it.
const NAMED = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);

function decodeEntities(html) {
  return html.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    if (code[0] !== "#") return NAMED.get(code.toLowerCase()) ?? match;
    const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point <= 0x10ffff ? String.fromCodePoint(point) : match;
  });
}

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

/** The body as text, or null (after a log line) if it could not be read. Never throws. */
async function readText(url, label, init = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      if (attempt >= ATTEMPTS) {
        console.log(`${label}: could not be read (${err})`);
        return null;
      }
    }
  }
}

async function readLivePage(now) {
  // HTML is not kept in Cloudflare's cache by default, and the site sends it
  // with "max-age=0, must-revalidate". "no-store" and a query string that is
  // new on every run make sure of a current copy even if a cache rule is
  // added to the zone one day. The site ignores the query string.
  const html = await readText(`${SITE_URL}?rebuild-check=${now.getTime()}`, "Live page", { cache: "no-store" });
  if (html === null) return null;
  // A cut-off page, or some other page answering at this address, must not
  // look like a home page with everything missing.
  if (!html.includes("</html>") || !html.includes(SITE_URL)) {
    console.log("Live page: the response is not the complete home page");
    return null;
  }
  return html;
}

// --- The check ---

function age(item, now) {
  const hours = (now.getTime() - item.published) / HOUR_MS;
  if (!item.published) return "feed time unknown";
  if (Math.abs(hours) < 1) return `feed time ${Math.round(hours * 60)} min ago`;
  return hours < 48 ? `feed time ${Math.round(hours)} h ago` : `feed time ${Math.round(hours / 24)} days ago`;
}

/**
 * Reads both feeds and the live home page.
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
  const [sermonXml, announcementXml, html] = await Promise.all([
    readText(SERMON_FEED_URL, "Sermon feed"),
    readText(ANNOUNCEMENT_FEED_URL, "Announcement feed"),
    readLivePage(now),
  ]);

  // The redesigned home page only surfaces a weekly-newsletter link. With
  // the previous page still live, retain the original checks.
  const newsletterLink = html?.match(/<a\b[^>]*\sdata-upcoming-newsletter(?=[\s=>])[^>]*>/)?.[0];
  const newsletterOnly = newsletterLink !== undefined;
  const sermon = newsletterOnly || sermonXml === null ? null : newestSermon(sermonXml, now);
  if (!newsletterOnly && sermonXml !== null && !sermon) console.log("Sermon feed: no usable sermon recording");
  const announcement = announcementXml === null ? null : newestAnnouncement(announcementXml, newsletterOnly);
  if (announcementXml !== null && !announcement) console.log("Announcement feed: no usable announcement");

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
      onPage: html !== null && pageHasLink(newsletterLink ?? html, announcement.href),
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
  if (items.length === 0) {
    console.log("Decision: no rebuild (neither feed gave an item to check)");
    return null;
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
