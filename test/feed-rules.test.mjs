// Tests for the feed rules (src/data/feed-rules.ts) and the reader and
// decoder under them (src/data/xml.ts). No dependencies and no network: run
// `npm test` in the repository root.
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
  SERMON_PLAYLIST_ID,
  SERMON_PLAYLIST_URL,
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

  test('the sermon feed is a YouTube playlist feed, and the time zone is one Intl knows', () => {
    const url = new URL(SERMON_FEED_URL);
    assert.equal(url.origin + url.pathname, 'https://www.youtube.com/feeds/videos.xml');
    // A playlist's feed, not the channel's own (channel_id), which holds videos of every kind.
    assert.deepEqual([...url.searchParams.keys()], ['playlist_id']);
    assert.equal(url.searchParams.get('playlist_id'), SERMON_PLAYLIST_ID);
    assert.match(SERMON_PLAYLIST_ID, /^PL[\w-]+$/);
    // The page of the same playlist, where "More sermons on YouTube" on the Sermons page leads.
    assert.equal(SERMON_PLAYLIST_URL, `https://www.youtube.com/playlist?list=${SERMON_PLAYLIST_ID}`);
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

describe('sermon titles', () => {
  // Tuesday, December 22, 2026, so a service on Sunday the 20th is in the past.
  const now = new Date(Date.UTC(2026, 11, 22, 20, 37));
  const PUBLISHED = '2026-12-21T02:00:00+00:00';
  /** A feed entry as YouTube writes one. The title is written as given, so a test can spell out its character references. */
  const entry = (title, id = 'aaaaaaaaaaa', published = PUBLISHED) =>
    `<entry><id>yt:video:${id}</id><yt:videoId>${id}</yt:videoId><title>${title}</title><published>${published}</published><media:group><media:title>${title}</media:title><media:description>Sunday worship</media:description></media:group></entry>`;
  /** The one recording read from a feed holding only a video with this title, or null if it does not count. */
  const read = (title) => {
    const recordings = sermonRecordings(`<feed><title>Channel</title>${entry(title)}</feed>`, now);
    assert.ok(recordings.length <= 1);
    return recordings[0] ?? null;
  };
  /** Checks that the video counts as the sermon of that date, and gives the sermon title read from it. */
  const sermonTitle = (title, date = '2026-12-20') => {
    const recording = read(title);
    assert.notEqual(recording, null, `"${title}" should count as a sermon`);
    assert.equal(recording.date, date, title);
    return recording.sermonTitle;
  };

  test('a title with only the date: a sermon with no sermon title', () => {
    assert.deepEqual(read('2026-12-20 Sunday Service'), {
      videoId: 'aaaaaaaaaaa',
      date: '2026-12-20',
      sermonTitle: '',
      published: Date.parse(PUBLISHED),
    });
  });

  test('a title with the sermon’s title after " | "', () => {
    assert.deepEqual(read('2026-12-20 Sunday Service | Advent - Sent to bring us home'), {
      videoId: 'aaaaaaaaaaa',
      date: '2026-12-20',
      sermonTitle: 'Advent - Sent to bring us home',
      published: Date.parse(PUBLISHED),
    });
  });

  test('only the first "|" divides: a sermon title with a "|" of its own is kept whole', () => {
    assert.equal(sermonTitle('2026-12-20 Sunday Service | Advent | Sent to bring us home'), 'Advent | Sent to bring us home');
    assert.equal(sermonTitle('2026-12-20 Sunday Service | Luke 2 | Advent | Part 3'), 'Luke 2 | Advent | Part 3');
    assert.equal(sermonTitle('2026-12-20 Sunday Service | Either|Or'), 'Either|Or');
    assert.equal(sermonTitle('2026-12-20 Sunday Service || Advent'), '| Advent');
    // Even a sermon title that looks like the start of a video's title.
    assert.equal(sermonTitle('2026-12-20 Sunday Service | 2026-12-13 Sunday Service | Advent'), '2026-12-13 Sunday Service | Advent');
  });

  test('space around the "|" and the sermon title is trimmed, and a run of space inside it is one space', () => {
    for (const title of [
      '2026-12-20 Sunday Service | Advent',
      '2026-12-20 Sunday Service|Advent',
      '2026-12-20 Sunday Service |Advent',
      '2026-12-20 Sunday Service| Advent',
      '2026-12-20 Sunday Service  |  Advent  ',
      '2026-12-20 Sunday Service\t|\n   Advent\n',
      '  2026-12-20   Sunday Service | Advent',
      // No-break spaces, as a character and as a reference.
      '2026-12-20 Sunday Service\u00a0|\u00a0Advent',
      '2026-12-20 Sunday Service&#160;|&nbsp;Advent&#xA0;',
    ]) {
      assert.equal(sermonTitle(title), 'Advent', JSON.stringify(title));
    }
    assert.equal(sermonTitle('2026-12-20 Sunday Service |  Advent  -   Sent to\n bring us home '), 'Advent - Sent to bring us home');
  });

  test('a "|" with nothing to read after it: a sermon with no sermon title', () => {
    for (const title of [
      '2026-12-20 Sunday Service |',
      '2026-12-20 Sunday Service|',
      '2026-12-20 Sunday Service |   ',
      '2026-12-20 Sunday Service | &#160; ',
      // Nothing but more bars, punctuation, or a character that cannot be seen.
      '2026-12-20 Sunday Service | |',
      '2026-12-20 Sunday Service | -',
      '2026-12-20 Sunday Service | &#8203;',
    ]) {
      assert.equal(sermonTitle(title), '', JSON.stringify(title));
    }
  });

  test('other text after "Sunday Service" still counts as a sermon, and is never a sermon title', () => {
    for (const title of [
      '2026-12-20 Sunday Service (fixed audio)',
      '2026-12-20 Sunday Service - fixed audio',
      '2026-12-20 Sunday Service: Advent',
      '2026-12-20 Sunday Service Advent',
      '2026-12-20 Sunday Services',
      '2026-12-20 Sunday Service 2',
      // A "|" that does not come straight after "Sunday Service" is part of that other text.
      '2026-12-20 Sunday Service (fixed audio) | Advent',
      '2026-12-20 Sunday Service - Advent | Part 2',
      '2026-12-20 Sunday Services | Advent',
    ]) {
      assert.equal(sermonTitle(title), '', title);
    }
    // After the "|", though, everything is the sermon's title, a note included.
    assert.equal(sermonTitle('2026-12-20 Sunday Service | Advent (fixed audio)'), 'Advent (fixed audio)');
  });

  test('the channel’s other videos are not sermons, with a "|" or without', () => {
    for (const title of [
      '2026-12-13 Christmas Presentation',
      '2025 VBS: Magnified',
      '2025 Holiday Season Intro',
      'Christ Central East Bay Live Stream',
      'Sunday Service',
      'Sunday Service 2026-12-20',
      'Sunday Service | Advent - Sent to bring us home',
      '2026-12-20 | Advent - Sent to bring us home',
      '2026-12-20 Christmas Presentation | Sunday Service',
      '2026-12-20 Advent | Sunday Service',
      'Advent | 2026-12-20 Sunday Service',
      '2026-12-20 Sunday | Service',
      '2026-12-20Sunday Service | Advent',
      '26-12-20 Sunday Service | Advent',
      '2026/12/20 Sunday Service | Advent',
      '',
    ]) {
      assert.equal(read(title), null, title);
    }
  });

  test('character references in the title are decoded, once, by the site’s one decoder', () => {
    // The feed is XML, so it writes "&" as "&amp;", and may write any character as a number.
    assert.equal(sermonTitle('2026-12-20 Sunday Service | Grace &amp; Truth'), 'Grace & Truth');
    assert.equal(sermonTitle('2026-12-20 Sunday Service | Who&#39;s &quot;my neighbor&quot;?'), 'Who\'s "my neighbor"?');
    assert.equal(sermonTitle('2026-12-20 Sunday Service | God&#8217;s promise &#x2014; kept'), 'God’s promise — kept');
    // The "|" itself, as a number, in either place.
    assert.equal(sermonTitle('2026-12-20 Sunday Service &#124; Advent'), 'Advent');
    assert.equal(sermonTitle('2026-12-20 Sunday Service&#x7C;Advent &#x7c; Part 2'), 'Advent | Part 2');
    // CDATA, should the feed ever use it.
    assert.equal(sermonTitle('<![CDATA[2026-12-20 Sunday Service | Grace & Truth]]>'), 'Grace & Truth');
    // One pass: what someone typed as "&amp;" on YouTube stays as they typed it.
    assert.equal(sermonTitle('2026-12-20 Sunday Service | Grace &amp;amp; Truth'), 'Grace &amp; Truth');
  });

  test('the sermon title is plain text: markup in it is kept as characters for the page to escape', () => {
    assert.equal(
      sermonTitle('2026-12-20 Sunday Service | &lt;b&gt;Advent&lt;/b&gt; &lt;script&gt;alert(1)&lt;/script&gt;'),
      '<b>Advent</b> <script>alert(1)</script>',
    );
    assert.equal(sermonTitle('2026-12-20 Sunday Service | "Advent" onload="x'), '"Advent" onload="x');
  });

  test('the match ignores case, and keeps the sermon title’s own', () => {
    assert.equal(sermonTitle('2026-12-20 SUNDAY SERVICE | advent - SENT to bring us home'), 'advent - SENT to bring us home');
    assert.equal(sermonTitle('2026-12-20 sunday service'), '');
  });

  test('a title in another script is a title', () => {
    assert.equal(sermonTitle('2026-12-20 Sunday Service | 대림절 - 우리를 집으로'), '대림절 - 우리를 집으로');
  });

  test('the date, video ID and tomorrow checks apply whichever way the video is titled', () => {
    assert.equal(read('2026-02-30 Sunday Service | Advent'), null);
    assert.equal(read('2026-13-01 Sunday Service | Advent'), null);
    // Now is December 22 in Pacific time, so the 23rd is allowed and the 24th is not.
    assert.equal(sermonTitle('2026-12-23 Sunday Service | Advent', '2026-12-23'), 'Advent');
    assert.equal(read('2026-12-24 Sunday Service | Advent'), null);
    for (const id of ['short', 'aaaa/aaaaaa', 'aaaaaaaaaaaa']) {
      assert.deepEqual(sermonRecordings(`<feed>${entry('2026-12-20 Sunday Service | Advent', id)}</feed>`, now), [], id);
    }
  });

  test('old and new titles together are ordered by service date, then by upload time', () => {
    const feed = `<feed>${[
      entry('2026-12-06 Sunday Service', 'aaaaaaaaaaa', '2026-12-08T00:00:00+00:00'),
      entry('2026-12-20 Sunday Service | Advent - Sent to bring us home', 'bbbbbbbbbbb', '2026-12-21T00:00:00+00:00'),
      entry('2026-12-13 Christmas Presentation', 'ccccccccccc', '2026-12-22T00:00:00+00:00'),
      entry('2026-12-13 Sunday Service (fixed audio)', 'ddddddddddd', '2026-12-16T00:00:00+00:00'),
      entry('2026-12-13 Sunday Service | Advent - Promised long ago', 'eeeeeeeeeee', '2026-12-14T00:00:00+00:00'),
      entry('2026-11-29 Sunday Service |', 'fffffffffff', '2026-12-01T00:00:00+00:00'),
    ].join('')}</feed>`;
    assert.deepEqual(
      sermonRecordings(feed, now).map((sermon) => [sermon.videoId, sermon.date, sermon.sermonTitle]),
      [
        ['bbbbbbbbbbb', '2026-12-20', 'Advent - Sent to bring us home'],
        ['ddddddddddd', '2026-12-13', ''],
        ['eeeeeeeeeee', '2026-12-13', 'Advent - Promised long ago'],
        ['aaaaaaaaaaa', '2026-12-06', ''],
        ['fffffffffff', '2026-11-29', ''],
      ],
    );
  });

  test('a "|" in the description, or in <media:title>, is not read as the title’s', () => {
    const feed = `<feed><entry><yt:videoId>aaaaaaaaaaa</yt:videoId><title>2026-12-20 Sunday Service</title><published>${PUBLISHED}</published><media:group><media:title>2026-12-20 Sunday Service | From media title</media:title><media:description>2026-12-20 Sunday Service | From the description</media:description></media:group></entry></feed>`;
    assert.equal(sermonRecordings(feed, now)[0].sermonTitle, '');
  });

  // The excluded name is written in excluded-name.mjs and nowhere else, tests included, so
  // this reads the rule instead of trying it: the check is given the video's whole title,
  // and the sermon's title is a part of that title and of nothing else.
  test('the excluded-name check is given the whole title, which holds the sermon’s title', () => {
    const rules = source('../src/data/feed-rules.ts');
    assert.match(rules, /const fullTitle = text\(head, 'title'\);\s*const match = fullTitle\.match\(SERMON_TITLE\);/);
    assert.match(rules, /if \(mentionsExcludedName\(fullTitle, text\(entry, 'media:description'\), videoId\)\) continue;/);
    assert.match(rules, /const \[, year, month, day, afterBar\] = match;/);
    assert.match(rules, /sermonTitle: sermonTitleFrom\(afterBar\)/);
  });
});

describe('one copy of the rules', () => {
  test('the site’s readers take the rules and the addresses from feed-rules.ts', () => {
    const sermons = source('../src/data/sermons.ts');
    const announcements = source('../src/data/announcements.ts');
    for (const file of [sermons, announcements]) {
      assert.match(file, /from ["']\.\/feed-rules\.ts["']/);
      // No address, id or title pattern of its own.
      assert.doesNotMatch(file, /campaign-archive\.com|feeds\/videos\.xml|Sunday Service\/|mailchi\\\.mp/);
    }
    assert.match(sermons, /sermonRecordings\(/);
    assert.match(announcements, /churchEmails\(/);
  });

  test('nothing but xml.ts decodes character references', () => {
    const file = source('../src/data/newsletter.ts');
    assert.match(file, /import \{[^}]*\bdecodeEntities\b[^}]*\} from ["']\.\/xml\.ts["']/);
    assert.doesNotMatch(file, /fromCodePoint|&#x|\['amp'|\["amp"/);
  });
});

// --- Which sermon and which email are the newest ---
//
// What the home page shows as the latest of each. Written against whole feeds,
// in the order and with the mistakes a feed can have.

const NOW = Date.UTC(2026, 11, 16, 20, 37);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const OLD_VIDEO = 'aaaaaaaaaaa';
const NEW_VIDEO = 'bbbbbbbbb-_';
const OLD_LINK = 'https://mailchi.mp/abc123/newsletter-1';
const NEW_LINK = 'https://mailchi.mp/abc123/newsletter-2';

// --- Fixtures ---

function entry({ id, title, published = NOW - 10 * DAY, description = '' }) {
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
<feed><title>Channel</title>${entries.map(entry).join('\n')}</feed>`;
}

function item({ link, title = 'Weekly Newsletter', published = NOW - 10 * DAY, description = '<p>Hello</p>' }) {
  const pubDate = typeof published === 'string' ? published : new Date(published).toUTCString();
  return `<item>
  <title>${title}</title>
  <link>${link}</link>
  <description><![CDATA[${description}]]></description>
  <pubDate>${pubDate}</pubDate>
 </item>`;
}

function announcementFeed(...items) {
  return `<?xml version="1.0"?><rss><channel><title>Archive</title>
<link>https://example.com/archive</link>${items.map(item).join('\n')}</channel></rss>`;
}

const OLD_SERMON = { id: OLD_VIDEO, title: '2026-12-06 Sunday Service', published: NOW - 9 * DAY };

/** The sermon the site shows as its latest, or null if the feed has none. */
const newestSermon = (xml, now) => sermonRecordings(xml, now)[0] ?? null;
/** The church email the site shows as its newest, as its link and the moment it was sent, or null. */
function newestAnnouncement(xml) {
  const [newest] = churchEmails(xml);
  return newest ? { href: newest.href, published: newest.date.getTime() } : null;
}

describe('the latest sermon', () => {
  const now = new Date(NOW);
  const pick = (...entries) => newestSermon(sermonFeed(...entries), now);

  test('the newest service date wins, not the newest upload', () => {
    const sermon = pick(
      { id: OLD_VIDEO, title: '2026-11-29 Sunday Service', published: NOW - HOUR },
      { id: NEW_VIDEO, title: '2026-12-13 Sunday Service', published: NOW - 3 * DAY },
    );
    assert.deepEqual(sermon, { videoId: NEW_VIDEO, date: '2026-12-13', sermonTitle: '', published: NOW - 3 * DAY });
  });

  test('two recordings of one service: the later upload wins', () => {
    const sermon = pick(
      { id: NEW_VIDEO, title: '2026-12-13 Sunday Service (fixed audio)', published: NOW - DAY },
      { id: OLD_VIDEO, title: '2026-12-13 Sunday Service', published: NOW - 3 * DAY },
    );
    assert.equal(sermon.videoId, NEW_VIDEO);
  });

  describe('titles with the sermon’s title after a |', () => {
    const ADVENT = 'Advent - Sent to bring us home';

    test('such a recording is picked like any other, with its date, video ID and sermon title', () => {
      const sermon = pick(
        { id: OLD_VIDEO, title: '2026-12-06 Sunday Service | Advent - Promised long ago', published: NOW - 9 * DAY },
        { id: NEW_VIDEO, title: `2026-12-13 Sunday Service | ${ADVENT}`, published: NOW - 2 * DAY },
      );
      assert.deepEqual(sermon, { videoId: NEW_VIDEO, date: '2026-12-13', sermonTitle: ADVENT, published: NOW - 2 * DAY });
    });

    test('old and new titles together: the newest service date wins, whichever way it is titled', () => {
      // The channel as it will be while the older weeks keep their titles.
      const titled = pick(
        { id: 'ccccccccccc', title: '2026-11-29 Sunday Service', published: NOW - 16 * DAY },
        { id: NEW_VIDEO, title: `2026-12-13 Sunday Service | ${ADVENT}`, published: NOW - 2 * DAY },
        { id: 'ddddddddddd', title: '2026-12-13 Christmas Presentation', published: NOW - HOUR },
        OLD_SERMON,
      );
      assert.equal(titled.videoId, NEW_VIDEO);
      assert.equal(titled.sermonTitle, ADVENT);

      // And the other way round: an older week was given its title, the newest has none yet.
      const untitled = pick(
        { id: OLD_VIDEO, title: '2026-12-06 Sunday Service | Advent - Promised long ago', published: NOW - HOUR },
        { id: NEW_VIDEO, title: '2026-12-13 Sunday Service', published: NOW - 2 * DAY },
      );
      assert.deepEqual(untitled, { videoId: NEW_VIDEO, date: '2026-12-13', sermonTitle: '', published: NOW - 2 * DAY });
    });

    test('two recordings of one service, titled differently: the later upload still wins', () => {
      const reupload = pick(
        { id: OLD_VIDEO, title: '2026-12-13 Sunday Service', published: NOW - 3 * DAY },
        { id: NEW_VIDEO, title: `2026-12-13 Sunday Service | ${ADVENT}`, published: NOW - DAY },
      );
      assert.equal(reupload.videoId, NEW_VIDEO);
      const earlierIsTitled = pick(
        { id: OLD_VIDEO, title: `2026-12-13 Sunday Service | ${ADVENT}`, published: NOW - 3 * DAY },
        { id: NEW_VIDEO, title: '2026-12-13 Sunday Service (fixed audio)', published: NOW - DAY },
      );
      assert.equal(earlierIsTitled.videoId, NEW_VIDEO);
      assert.equal(earlierIsTitled.sermonTitle, '');
    });

    test('the date, video ID and tomorrow checks apply to them too', () => {
      assert.equal(pick({ id: NEW_VIDEO, title: `2026-12-17 Sunday Service | ${ADVENT}` }).videoId, NEW_VIDEO);
      assert.equal(pick({ id: NEW_VIDEO, title: `2026-12-18 Sunday Service | ${ADVENT}` }), null);
      assert.equal(pick({ id: NEW_VIDEO, title: `2026-02-30 Sunday Service | ${ADVENT}` }), null);
      assert.equal(pick({ id: 'short', title: `2026-12-13 Sunday Service | ${ADVENT}` }), null);
      assert.equal(pick({ id: NEW_VIDEO, title: `2027-12-12 Sunday Service | ${ADVENT}` }, OLD_SERMON).videoId, OLD_VIDEO);
    });

    test('an & in the sermon’s title, written as the feed writes it, does not get in the way', () => {
      const sermon = pick({ id: NEW_VIDEO, title: '2026-12-13 Sunday Service | Grace &amp; Truth | Part 2' }, OLD_SERMON);
      assert.equal(sermon.videoId, NEW_VIDEO);
      assert.equal(sermon.sermonTitle, 'Grace & Truth | Part 2');
    });
  });

  test('the title match ignores case and needs the date first', () => {
    assert.equal(pick({ id: NEW_VIDEO, title: '2026-12-13 sunday service' }).videoId, NEW_VIDEO);
    assert.equal(pick({ id: NEW_VIDEO, title: 'Recording: 2026-12-13 Sunday Service' }), null);
    assert.equal(pick({ id: NEW_VIDEO, title: '2026-12-13 Christmas Concert' }), null);
  });

  test('a video ID that is not 11 letters, digits, _ or - is skipped', () => {
    assert.equal(pick({ id: 'short', title: '2026-12-13 Sunday Service' }), null);
    assert.equal(pick({ id: 'aaaa/aaaaaa', title: '2026-12-13 Sunday Service' }), null);
  });

  test('a date that does not exist is skipped', () => {
    assert.equal(pick({ id: NEW_VIDEO, title: '2026-02-30 Sunday Service' }), null);
    assert.equal(pick({ id: NEW_VIDEO, title: '2026-13-01 Sunday Service' }), null);
  });

  test('a date later than tomorrow in Pacific time is skipped', () => {
    // NOW is December 16 in Pacific time, so December 17 is allowed and December 18 is not.
    assert.equal(pick({ id: NEW_VIDEO, title: '2026-12-17 Sunday Service' }).videoId, NEW_VIDEO);
    assert.equal(pick({ id: NEW_VIDEO, title: '2026-12-18 Sunday Service' }), null);
    assert.equal(pick({ id: NEW_VIDEO, title: '2027-12-13 Sunday Service' }, OLD_SERMON).videoId, OLD_VIDEO);
  });

  test('tomorrow is counted in Pacific time, not UTC', () => {
    // 05:00 UTC on December 17 is still 9 PM on December 16 in the Bay Area.
    const evening = new Date(Date.UTC(2026, 11, 17, 5));
    const feed = sermonFeed({ id: NEW_VIDEO, title: '2026-12-18 Sunday Service' });
    assert.equal(newestSermon(feed, evening), null);
  });
});

describe('the newest church email', () => {
  const pick = (...items) => newestAnnouncement(announcementFeed(...items));

  test('the newest by date wins, whatever the order in the feed', () => {
    const announcement = pick(
      { link: OLD_LINK, published: NOW - 7 * DAY },
      { link: NEW_LINK, published: 'Wed, 16 Dec 2026 19:48:32 +0000' },
      { link: 'https://mailchi.mp/abc123/newsletter-0', published: NOW - 14 * DAY },
    );
    assert.deepEqual(announcement, { href: NEW_LINK, published: Date.UTC(2026, 11, 16, 19, 48, 32) });
  });

  test('only https links to mailchi.mp count', () => {
    assert.equal(pick({ link: 'https://example.com/newsletter' }), null);
    assert.equal(pick({ link: 'http://mailchi.mp/abc123/newsletter' }), null);
    assert.equal(pick({ link: 'https://notmailchi.mp/abc123/newsletter' }), null);
    assert.equal(pick({ link: 'not a link' }), null);
    assert.equal(pick({ link: 'https://eepurl.mailchi.mp/x' }).href, 'https://eepurl.mailchi.mp/x');
  });

  test('an item with no title or no readable date is skipped', () => {
    assert.equal(pick({ link: NEW_LINK, title: '' }), null);
    assert.equal(pick({ link: NEW_LINK, published: 'someday' }), null);
  });

  test('tags inside the email’s own HTML are not read as the item’s', () => {
    const description = `<title>Inner</title><link>https://mailchi.mp/inner/page</link><pubDate>${new Date(NOW).toUTCString()}</pubDate>`;
    const feed = `<rss><channel><item><description>${description}</description><title>Outer</title><link>${OLD_LINK}</link><pubDate>${new Date(NOW - DAY).toUTCString()}</pubDate></item></channel></rss>`;
    assert.deepEqual(newestAnnouncement(feed), { href: OLD_LINK, published: NOW - DAY });
  });
});

