// Tests for the rebuild Worker. No dependencies: run `node --test` in
// workers/monthly-rebuild/. fetch is replaced with a stub, so nothing here
// touches the network or the real deploy hook.
//
// This file is not part of the Worker (wrangler bundles only what
// src/index.js imports) or of the site's build.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, mock, test } from "node:test";

import {
  ANNOUNCEMENT_FEED_URL,
  SERMON_FEED_URL,
  SITE_URL,
  isContentCheckCron,
  newestAnnouncement,
  newestSermon,
  pageHasLink,
  pageHasVideoId,
} from "../src/content-check.js";
import worker from "../src/index.js";

const HOOK = "https://hook.example/deploy";
const HOURLY = "37 * * * *";
const WEEKLY = "0 4 * * THU";
const JAN_31 = "0 9 31 1 *";

// Wednesday, December 16, 2026, 20:37 UTC (12:37 PM in the Bay Area). Hour 20
// is not one of the retry hours (00, 06, 12, 18).
const NOW = Date.UTC(2026, 11, 16, 20, 37);
const RETRY_HOUR = Date.UTC(2026, 11, 16, 18, 37);
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const OLD_VIDEO = "aaaaaaaaaaa";
const NEW_VIDEO = "bbbbbbbbb-_";
const OLD_LINK = "https://mailchi.mp/abc123/newsletter-1";
const NEW_LINK = "https://mailchi.mp/abc123/newsletter-2";

// --- Fixtures ---

function entry({ id, title, published = NOW - 10 * DAY, description = "" }) {
  return `<entry>
  <id>yt:video:${id}</id>
  <yt:videoId>${id}</yt:videoId>
  <title>${title}</title>
  <published>${new Date(published).toISOString()}</published>
  <media:group>
   <media:title>${title}</media:title>
   <media:description>${description}</media:description>
  </media:group>
 </entry>`;
}

function sermonFeed(...entries) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed><title>Channel</title>${entries.map(entry).join("\n")}</feed>`;
}

function item({ link, title = "Weekly Newsletter", published = NOW - 10 * DAY, description = "<p>Hello</p>" }) {
  const pubDate = typeof published === "string" ? published : new Date(published).toUTCString();
  return `<item>
  <title>${title}</title>
  <link>${link}</link>
  <description><![CDATA[${description}]]></description>
  <pubDate>${pubDate}</pubDate>
 </item>`;
}

function announcementFeed(...items) {
  return `<?xml version="1.0"?><rss><channel><title>Archive</title>
<link>https://example.com/archive</link>${items.map(item).join("\n")}</channel></rss>`;
}

/** A home page that shows this video and these links, written the way the site's HTML writes them. */
function homePage({ videoId = OLD_VIDEO, links = [OLD_LINK] } = {}) {
  const escaped = (link) => link.replaceAll("&", "&#38;");
  return `<!DOCTYPE html><html><head><link rel="canonical" href="${SITE_URL}"></head><body>
${links.map((link) => `<a href="${escaped(link)}">Newsletter</a>`).join("")}
${videoId ? `<a href="https://www.youtube.com/watch?v=${videoId}"><img src="https://i.ytimg.com/vi/${videoId}/hqdefault.jpg"></a>` : ""}
</body></html>`;
}

const OLD_SERMON = { id: OLD_VIDEO, title: "2026-12-06 Sunday Service", published: NOW - 9 * DAY };
const OLD_ITEM = { link: OLD_LINK, published: NOW - 7 * DAY };

// --- The fetch stub ---

let calls;
let logs;

/**
 * Replaces fetch. Each of sermons, announcements, page and hook is the body
 * to answer with, a number for an HTTP error status, or a function called
 * with the attempt number (from 1) that returns either of those or throws.
 */
function stubFetch({ sermons = sermonFeed(OLD_SERMON), announcements = announcementFeed(OLD_ITEM), page = homePage(), hook = '{"success":true}' } = {}) {
  const routes = [
    [SERMON_FEED_URL, "sermons", sermons],
    [ANNOUNCEMENT_FEED_URL, "announcements", announcements],
    [SITE_URL, "page", page],
    [HOOK, "hook", hook],
  ];
  calls = { sermons: [], announcements: [], page: [], hook: [] };
  mock.method(globalThis, "fetch", async (url, init = {}) => {
    const route = routes.find(([prefix]) => String(url).startsWith(prefix));
    assert.ok(route, `unexpected fetch of ${url}`);
    const [, name, answer] = route;
    calls[name].push({ url: String(url), init });
    const result = typeof answer === "function" ? answer(calls[name].length) : answer;
    return typeof result === "number" ? new Response("error", { status: result }) : new Response(result);
  });
}

function run(cron, time = NOW) {
  return worker.scheduled({ cron, scheduledTime: time }, { DEPLOY_HOOK_URL: HOOK });
}

const rebuilds = () => calls.hook.length;
const logged = () => logs.join("\n");

beforeEach(() => {
  logs = [];
  mock.method(console, "log", (line) => logs.push(String(line)));
});

afterEach(() => {
  mock.restoreAll();
});

// --- The scheduled handler ---

describe("unconditional crons", () => {
  for (const cron of [WEEKLY, JAN_31]) {
    test(`"${cron}" rebuilds without looking at anything`, async () => {
      stubFetch();
      await run(cron);
      assert.equal(rebuilds(), 1);
      assert.equal(calls.hook[0].init.method, "POST");
      assert.equal(calls.sermons.length + calls.announcements.length + calls.page.length, 0);
      assert.match(logged(), new RegExp(`Rebuild triggered \\(${cron.replaceAll("*", "\\*")}\\)`));
    });
  }

  test("a deploy hook error fails the run", async () => {
    stubFetch({ hook: 500 });
    await assert.rejects(run(WEEKLY), /Deploy hook returned 500/);
  });

  test("a missing secret fails the run, for either kind of cron", async () => {
    stubFetch();
    for (const cron of [WEEKLY, HOURLY]) {
      await assert.rejects(worker.scheduled({ cron, scheduledTime: NOW }, {}), /DEPLOY_HOOK_URL secret is not set/);
    }
    assert.equal(rebuilds(), 0);
  });
});

describe("hourly content check", () => {
  test("a new sermon that is not on the live site: rebuild", async () => {
    stubFetch({
      sermons: sermonFeed({ id: NEW_VIDEO, title: "2026-12-13 Sunday Service", published: NOW - HOUR }, OLD_SERMON),
    });
    await run(HOURLY);
    assert.equal(rebuilds(), 1);
    assert.match(logged(), new RegExp(`video ${NEW_VIDEO}.*NOT on the live site`));
    assert.match(logged(), new RegExp(`${OLD_LINK}.*: on the live site`));
    assert.match(logged(), /Decision: rebuild/);
  });

  test("a new announcement that is not on the live site: rebuild", async () => {
    stubFetch({
      announcements: announcementFeed(OLD_ITEM, { link: NEW_LINK, published: NOW - 30 * MINUTE }),
    });
    await run(HOURLY);
    assert.equal(rebuilds(), 1);
    assert.match(logged(), new RegExp(`${NEW_LINK}.*NOT on the live site`));
  });

  test("a current Upcoming Events link ignores sermons and one-off mailings", async () => {
    stubFetch({
      page: homePage({ videoId: null }).replace('<a href=', '<a data-upcoming-newsletter href='),
      announcements: announcementFeed(OLD_ITEM, { link: NEW_LINK, title: "Holiday reminder", published: NOW - MINUTE }),
    });
    await run(HOURLY);
    assert.equal(rebuilds(), 0);
  });

  test("a newer weekly issue triggers a rebuild even if the issue is linked elsewhere", async () => {
    stubFetch({
      page: homePage({ videoId: null, links: [OLD_LINK, NEW_LINK] }).replace('<a href=', '<a data-upcoming-newsletter href='),
      announcements: announcementFeed({ link: NEW_LINK, published: NOW - MINUTE }, OLD_ITEM),
    });
    await run(HOURLY);
    assert.equal(rebuilds(), 1);
    assert.match(logged(), /newsletter-2.*NOT on the live site/);
  });

  test("both already on the live site: no rebuild", async () => {
    // Both are new, and the link has an "&", which the page writes as an entity.
    const link = "https://mailchi.mp/abc123/newsletter?e=1&id=2";
    stubFetch({
      sermons: sermonFeed({ id: NEW_VIDEO, title: "2026-12-13 Sunday Service", published: NOW - HOUR }, OLD_SERMON),
      announcements: announcementFeed({ link: link.replace("&", "&amp;"), published: NOW - HOUR }, OLD_ITEM),
      page: homePage({ videoId: NEW_VIDEO, links: [link, OLD_LINK] }),
    });
    await run(HOURLY);
    assert.equal(rebuilds(), 0);
    assert.match(logged(), /Decision: no rebuild \(both are on the live site\)/);
  });

  test("the live page is read fresh: no-store and a new query string each run", async () => {
    stubFetch();
    await run(HOURLY, NOW);
    await run(HOURLY, NOW + HOUR);
    const [first, second] = calls.page;
    assert.equal(first.init.cache, "no-store");
    assert.ok(first.url.startsWith(`${SITE_URL}?`));
    assert.notEqual(first.url, second.url);
  });

  test("YouTube videos that are not titled as sermons are ignored", async () => {
    stubFetch({
      sermons: sermonFeed(
        { id: NEW_VIDEO, title: "Christ Central East Bay Live Stream", published: NOW - HOUR },
        { id: "ccccccccccc", title: "Sunday Service 2026-12-13", published: NOW - HOUR },
        { id: "ddddddddddd", title: "2025 VBS: Magnified", published: NOW - HOUR },
        OLD_SERMON,
      ),
    });
    await run(HOURLY);
    assert.equal(rebuilds(), 0);
    assert.match(logged(), new RegExp(`video ${OLD_VIDEO}`));
  });

  describe("failures never cause a rebuild", () => {
    const newSermon = sermonFeed({ id: NEW_VIDEO, title: "2026-12-13 Sunday Service", published: NOW - HOUR });
    const newAnnouncement = announcementFeed({ link: NEW_LINK, published: NOW - HOUR });

    test("both feeds answer with an error", async () => {
      stubFetch({ sermons: 503, announcements: 500 });
      await run(HOURLY);
      assert.equal(rebuilds(), 0);
      assert.match(logged(), /Sermon feed: could not be read/);
      assert.match(logged(), /Announcement feed: could not be read/);
    });

    test("a feed that cannot be reached at all", async () => {
      const down = () => {
        throw new TypeError("fetch failed");
      };
      stubFetch({ sermons: down, announcements: down });
      await run(HOURLY);
      assert.equal(rebuilds(), 0);
    });

    test("feeds that hold nothing usable", async () => {
      stubFetch({ sermons: "<html>Sorry</html>", announcements: announcementFeed() });
      await run(HOURLY);
      assert.equal(rebuilds(), 0);
      assert.match(logged(), /no usable sermon recording/);
      assert.match(logged(), /no usable announcement/);
    });

    test("one feed down, the other item on the live site", async () => {
      stubFetch({ sermons: 503 });
      await run(HOURLY);
      assert.equal(rebuilds(), 0);
    });

    test("the live page answers with an error, whatever the feeds say", async () => {
      stubFetch({ sermons: newSermon, announcements: newAnnouncement, page: 500 });
      await run(HOURLY);
      assert.equal(rebuilds(), 0);
      assert.match(logged(), /the live page could not be checked/);
    });

    test("the live page is cut off, or is some other page", async () => {
      for (const page of [homePage().slice(0, 60), "<html><body>Just a moment...</body></html>"]) {
        stubFetch({ sermons: newSermon, announcements: newAnnouncement, page });
        await run(HOURLY);
        assert.equal(rebuilds(), 0);
      }
    });
  });

  test("one feed down, the other feed's new item missing: rebuild for that item", async () => {
    stubFetch({
      sermons: 503,
      announcements: announcementFeed({ link: NEW_LINK, published: NOW - HOUR }),
    });
    await run(HOURLY);
    assert.equal(rebuilds(), 1);
  });

  test("a failed read is tried once more", async () => {
    stubFetch({ sermons: (attempt) => (attempt === 1 ? 503 : sermonFeed(OLD_SERMON)) });
    await run(HOURLY);
    assert.equal(calls.sermons.length, 2);
    assert.match(logged(), /both are on the live site/);
  });

  describe("loop guard", () => {
    // What a build that did not help looks like: the item is still missing hours later.
    const stuck = {
      sermons: sermonFeed({ id: NEW_VIDEO, title: "2026-12-13 Sunday Service", published: NOW - 2 * DAY }, OLD_SERMON),
      announcements: announcementFeed({ link: NEW_LINK, published: NOW - 5 * HOUR }, OLD_ITEM),
    };

    test("an item that is missing but no longer new: no rebuild this hour", async () => {
      stubFetch(stuck);
      await run(HOURLY);
      assert.equal(rebuilds(), 0);
      assert.match(logged(), /Decision: no rebuild this hour/);
    });

    test("the same item on a retry run (00, 06, 12, 18 UTC): rebuild", async () => {
      stubFetch(stuck);
      await run(HOURLY, RETRY_HOUR);
      assert.equal(rebuilds(), 1);
      assert.match(logged(), /retry run/);
    });

    test("a stuck item gets at most 3 rebuilds while new, then 4 a day", async () => {
      // An announcement sent at 20:30 that never reaches the site, checked every hour for two days.
      stubFetch({ announcements: announcementFeed({ link: NEW_LINK, published: NOW - 7 * MINUTE }, OLD_ITEM) });
      for (let hour = 0; hour < 48; hour++) await run(HOURLY, NOW + hour * HOUR);
      assert.equal(rebuilds(), 3 + 8);
    });

    test("a sermon with no readable upload time waits for a retry run", async () => {
      const feed = sermonFeed({ id: NEW_VIDEO, title: "2026-12-13 Sunday Service" }, OLD_SERMON).replace(
        /<published>[^<]*<\/published>/,
        "",
      );
      stubFetch({ sermons: feed });
      await run(HOURLY);
      assert.equal(rebuilds(), 0);
      await run(HOURLY, RETRY_HOUR);
      assert.equal(rebuilds(), 1);
    });
  });
});

// --- The pieces ---

describe("isContentCheckCron", () => {
  test("crons that repeat through the day are content checks", () => {
    for (const cron of [HOURLY, "*/30 * * * *", "7 */2 * * *"]) assert.equal(isContentCheckCron(cron), true, cron);
  });

  test("crons at a fixed time, and no cron at all, are unconditional rebuilds", () => {
    for (const cron of [WEEKLY, JAN_31, "30 10 1 * *", ""]) assert.equal(isContentCheckCron(cron), false, cron);
  });

  test("wrangler.jsonc has the weekly and January 31 crons and exactly one content check", () => {
    const config = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
    const crons = JSON.parse(config.match(/"crons":\s*(\[[^\]]*\])/)[1]);
    assert.ok(crons.includes(WEEKLY));
    assert.ok(crons.includes(JAN_31));
    assert.deepEqual(crons.filter(isContentCheckCron), [HOURLY]);
  });
});

describe("newestSermon", () => {
  const now = new Date(NOW);
  const pick = (...entries) => newestSermon(sermonFeed(...entries), now);

  test("the newest service date wins, not the newest upload", () => {
    const sermon = pick(
      { id: OLD_VIDEO, title: "2026-11-29 Sunday Service", published: NOW - HOUR },
      { id: NEW_VIDEO, title: "2026-12-13 Sunday Service", published: NOW - 3 * DAY },
    );
    assert.deepEqual(sermon, { videoId: NEW_VIDEO, date: "2026-12-13", published: NOW - 3 * DAY });
  });

  test("two recordings of one service: the later upload wins", () => {
    const sermon = pick(
      { id: NEW_VIDEO, title: "2026-12-13 Sunday Service (fixed audio)", published: NOW - DAY },
      { id: OLD_VIDEO, title: "2026-12-13 Sunday Service", published: NOW - 3 * DAY },
    );
    assert.equal(sermon.videoId, NEW_VIDEO);
  });

  test("the title match ignores case and needs the date first", () => {
    assert.equal(pick({ id: NEW_VIDEO, title: "2026-12-13 sunday service" }).videoId, NEW_VIDEO);
    assert.equal(pick({ id: NEW_VIDEO, title: "Recording: 2026-12-13 Sunday Service" }), null);
    assert.equal(pick({ id: NEW_VIDEO, title: "2026-12-13 Christmas Concert" }), null);
  });

  test("a video ID that is not 11 letters, digits, _ or - is skipped", () => {
    assert.equal(pick({ id: "short", title: "2026-12-13 Sunday Service" }), null);
    assert.equal(pick({ id: "aaaa/aaaaaa", title: "2026-12-13 Sunday Service" }), null);
  });

  test("a date that does not exist is skipped", () => {
    assert.equal(pick({ id: NEW_VIDEO, title: "2026-02-30 Sunday Service" }), null);
    assert.equal(pick({ id: NEW_VIDEO, title: "2026-13-01 Sunday Service" }), null);
  });

  test("a date later than tomorrow in Pacific time is skipped", () => {
    // NOW is December 16 in Pacific time, so December 17 is allowed and December 18 is not.
    assert.equal(pick({ id: NEW_VIDEO, title: "2026-12-17 Sunday Service" }).videoId, NEW_VIDEO);
    assert.equal(pick({ id: NEW_VIDEO, title: "2026-12-18 Sunday Service" }), null);
    assert.equal(pick({ id: NEW_VIDEO, title: "2027-12-13 Sunday Service" }, OLD_SERMON).videoId, OLD_VIDEO);
  });

  test("tomorrow is counted in Pacific time, not UTC", () => {
    // 05:00 UTC on December 17 is still 9 PM on December 16 in the Bay Area.
    const evening = new Date(Date.UTC(2026, 11, 17, 5));
    const feed = sermonFeed({ id: NEW_VIDEO, title: "2026-12-18 Sunday Service" });
    assert.equal(newestSermon(feed, evening), null);
  });
});

describe("newestAnnouncement", () => {
  const pick = (...items) => newestAnnouncement(announcementFeed(...items));

  test("the newest by date wins, whatever the order in the feed", () => {
    const announcement = pick(
      { link: OLD_LINK, published: NOW - 7 * DAY },
      { link: NEW_LINK, published: "Wed, 16 Dec 2026 19:48:32 +0000" },
      { link: "https://mailchi.mp/abc123/newsletter-0", published: NOW - 14 * DAY },
    );
    assert.deepEqual(announcement, { href: NEW_LINK, published: Date.UTC(2026, 11, 16, 19, 48, 32) });
  });

  test("only https links to mailchi.mp count", () => {
    assert.equal(pick({ link: "https://example.com/newsletter" }), null);
    assert.equal(pick({ link: "http://mailchi.mp/abc123/newsletter" }), null);
    assert.equal(pick({ link: "https://notmailchi.mp/abc123/newsletter" }), null);
    assert.equal(pick({ link: "not a link" }), null);
    assert.equal(pick({ link: "https://eepurl.mailchi.mp/x" }).href, "https://eepurl.mailchi.mp/x");
  });

  test("an item with no title or no readable date is skipped", () => {
    assert.equal(pick({ link: NEW_LINK, title: "" }), null);
    assert.equal(pick({ link: NEW_LINK, published: "someday" }), null);
  });

  test("tags inside the email's own HTML are not read as the item's", () => {
    const description = `<title>Inner</title><link>https://mailchi.mp/inner/page</link><pubDate>${new Date(NOW).toUTCString()}</pubDate>`;
    const feed = `<rss><channel><item><description>${description}</description><title>Outer</title><link>${OLD_LINK}</link><pubDate>${new Date(NOW - DAY).toUTCString()}</pubDate></item></channel></rss>`;
    assert.deepEqual(newestAnnouncement(feed), { href: OLD_LINK, published: NOW - DAY });
  });
});

describe("looking on the page", () => {
  test("a video ID counts only as a whole ID", () => {
    assert.equal(pageHasVideoId(homePage({ videoId: NEW_VIDEO }), NEW_VIDEO), true);
    assert.equal(pageHasVideoId(`<a href="https://youtu.be/x${NEW_VIDEO}">`, NEW_VIDEO), false);
    assert.equal(pageHasVideoId(`<a href="https://youtu.be/${NEW_VIDEO}x">`, NEW_VIDEO), false);
  });

  test("a link is found however its & is written", () => {
    const link = "https://mailchi.mp/abc123/newsletter?e=1&id=2";
    for (const amp of ["&", "&amp;", "&#38;", "&#x26;"]) {
      assert.equal(pageHasLink(`<a href="${link.replace("&", amp)}">`, link), true, amp);
    }
    assert.equal(pageHasLink(`<a href="${link.replace("&", "&amp;")}3">`, link), false);
  });

  test("a link counts only as a whole link", () => {
    assert.equal(pageHasLink(`<a href="${OLD_LINK}">`, OLD_LINK), true);
    assert.equal(pageHasLink(`<a href="${OLD_LINK}0">`, OLD_LINK), false);
    assert.equal(pageHasLink(`<a href="${OLD_LINK}0"><a href="${OLD_LINK}">`, OLD_LINK), true);
  });
});
