// Tests for what the site's build and the rebuild Worker share: the feed
// rules (src/data/feed-rules.ts) and the reader and decoder under them
// (src/data/xml.ts). No dependencies and no network: run `npm test` in the
// repository root.
//
// The rules for choosing the newest sermon and announcement are tested
// through the Worker (workers/monthly-rebuild/test/rebuild.test.js), which
// calls the same functions. This file covers what those tests do not.
//
// This file is not part of the site's build.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import {
  ANNOUNCEMENT_FEED_URL,
  ANNOUNCEMENTS_ARCHIVE_URL,
  MAILCHIMP_AUDIENCE_ID,
  MAILCHIMP_USER_ID,
  SERMON_FEED_URL,
  TIME_ZONE,
  churchEmails,
  sermonRecordings,
} from '../src/data/feed-rules.ts';
import { decodeEntities, text } from '../src/data/xml.ts';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('decodeEntities', () => {
  test('the named references every caller relies on', () => {
    assert.equal(decodeEntities('Tom &amp; Jerry &lt;b&gt; &quot;hi&quot; &apos;yo&apos;'), 'Tom & Jerry <b> "hi" \'yo\'');
    assert.equal(decodeEntities('a&nbsp;b'), 'a b');
    assert.equal(decodeEntities('&lsquo;a&rsquo; &ldquo;b&rdquo; 1&ndash;2 &mdash; &hellip;'), '‘a’ “b” 1–2 — …');
    assert.equal(decodeEntities('&AMP; &Amp;'), '& &');
  });

  test('numeric references, decimal and hexadecimal', () => {
    assert.equal(decodeEntities('&#38; &#x26; &#X26; &#8217; &#x1F600;'), '& & & ’ 😀');
  });

  test('what it does not know is left as written', () => {
    assert.equal(decodeEntities('&copy; &constructor; &toString; &#1114112; & &;'), '&copy; &constructor; &toString; &#1114112; & &;');
  });

  test('one pass: text that was escaped twice is unescaped once', () => {
    assert.equal(decodeEntities('&amp;lt;p&amp;gt; &amp;amp;'), '&lt;p&gt; &amp;');
  });
});

describe('text', () => {
  test('the first element of that name, trimmed, with CDATA unwrapped and references decoded', () => {
    const xml = '<item><title> <![CDATA[News & notes]]> </title><link>https://mailchi.mp/x?a=1&amp;b=2</link><title>second</title></item>';
    assert.equal(text(xml, 'title'), 'News & notes');
    assert.equal(text(xml, 'link'), 'https://mailchi.mp/x?a=1&b=2');
    assert.equal(text(xml, 'pubDate'), '');
  });
});

describe('the feeds’ addresses', () => {
  test('the Mailchimp addresses are built from the one pair of ids', () => {
    for (const [address, path] of [
      [ANNOUNCEMENT_FEED_URL, '/feed'],
      [ANNOUNCEMENTS_ARCHIVE_URL, '/home/'],
    ]) {
      const url = new URL(address);
      assert.equal(url.origin, 'https://us10.campaign-archive.com');
      assert.equal(url.pathname, path);
      assert.equal(url.searchParams.get('u'), MAILCHIMP_USER_ID);
      assert.equal(url.searchParams.get('id'), MAILCHIMP_AUDIENCE_ID);
    }
    assert.match(MAILCHIMP_USER_ID, /^[0-9a-f]{25}$/);
    assert.match(MAILCHIMP_AUDIENCE_ID, /^[0-9a-f]{10}$/);
  });

  test('the sermon feed is the YouTube channel feed, and the time zone is one Intl knows', () => {
    const url = new URL(SERMON_FEED_URL);
    assert.equal(url.origin + url.pathname, 'https://www.youtube.com/feeds/videos.xml');
    assert.match(url.searchParams.get('channel_id'), /^UC[\w-]{22}$/);
    assert.doesNotThrow(() => new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE }));
  });
});

describe('the rules', () => {
  const now = new Date(Date.UTC(2026, 11, 16, 20, 37));

  test('every sermon recording is returned, newest service first', () => {
    const entry = (id, title, published) =>
      `<entry><yt:videoId>${id}</yt:videoId><title>${title}</title><published>${published}</published><media:group><media:description></media:description></media:group></entry>`;
    const feed = `<feed>${[
      entry('aaaaaaaaaaa', '2026-11-29 Sunday Service', '2026-12-01T00:00:00+00:00'),
      entry('bbbbbbbbbbb', '2026-12-13 Sunday Service', '2026-12-14T00:00:00+00:00'),
      entry('ccccccccccc', 'Christmas Concert', '2026-12-15T00:00:00+00:00'),
      entry('ddddddddddd', '2026-12-06 Sunday Service', '2026-12-08T00:00:00+00:00'),
    ].join('')}</feed>`;
    assert.deepEqual(
      sermonRecordings(feed, now).map((sermon) => [sermon.videoId, sermon.date]),
      [
        ['bbbbbbbbbbb', '2026-12-13'],
        ['ddddddddddd', '2026-12-06'],
        ['aaaaaaaaaaa', '2026-11-29'],
      ],
    );
  });

  test('every church email is returned, newest first, with the feed item it came from', () => {
    const item = (slug, date) =>
      `<item><title>Newsletter ${slug}</title><link>https://mailchi.mp/abc/${slug}</link><description><![CDATA[<p>${slug} as a description</p>]]></description><content:encoded><![CDATA[<p>${slug} in full</p>]]></content:encoded><pubDate>${date}</pubDate></item>`;
    const feed = `<rss><channel>${item('one', 'Wed, 02 Dec 2026 19:00:00 +0000')}${item('two', 'Wed, 09 Dec 2026 19:00:00 +0000')}</channel></rss>`;
    const emails = churchEmails(feed);
    assert.deepEqual(
      emails.map((email) => [email.title, email.href, email.date.toISOString()]),
      [
        ['Newsletter two', 'https://mailchi.mp/abc/two', '2026-12-09T19:00:00.000Z'],
        ['Newsletter one', 'https://mailchi.mp/abc/one', '2026-12-02T19:00:00.000Z'],
      ],
    );
    // The site reads the email's HTML out of the item, so the item is whole, description and all.
    assert.match(emails[0].item, /two as a description/);
    assert.match(emails[0].item, /two in full/);
  });

  test('something that is not a feed gives nothing, and does not throw', () => {
    for (const body of ['', '<html><body>Sorry</body></html>', '<feed><entry><title>cut off']) {
      assert.deepEqual(sermonRecordings(body, now), []);
      assert.deepEqual(churchEmails(body), []);
    }
  });
});

describe('one copy of the rules', () => {
  // The site and the Worker once each had their own copy, kept alike by hand.
  test('the site’s readers and the Worker take the rules and the addresses from feed-rules.ts', () => {
    const worker = source('../workers/monthly-rebuild/src/content-check.js');
    const sermons = source('../src/data/sermons.ts');
    const announcements = source('../src/data/announcements.ts');
    for (const file of [worker, sermons, announcements]) {
      assert.match(file, /from ["'][./]*(src\/data\/)?feed-rules\.ts["']/);
      // No address, id or title pattern of its own.
      assert.doesNotMatch(file, /campaign-archive\.com|feeds\/videos\.xml|Sunday Service\/|mailchi\\\.mp/);
    }
    assert.match(worker, /sermonRecordings\(/);
    assert.match(sermons, /sermonRecordings\(/);
    assert.match(worker, /churchEmails\(/);
    assert.match(announcements, /churchEmails\(/);
  });

  test('nothing but xml.ts decodes character references', () => {
    for (const path of ['../src/data/newsletter.ts', '../workers/monthly-rebuild/src/content-check.js']) {
      const file = source(path);
      assert.match(file, /import \{[^}]*\bdecodeEntities\b[^}]*\} from ["'][./]*(src\/data\/)?xml\.ts["']/);
      assert.doesNotMatch(file, /fromCodePoint|&#x|\['amp'|\["amp"/);
    }
  });
});
