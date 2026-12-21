// Tests for what the build makes of the Mailchimp archive feed
// (src/data/announcements.ts): a build without the feed fails, and so does a
// build without the newest email's graphics, or without any one of them. No
// network: the feed and the graphics are handed in, so nothing is fetched,
// saved or re-encoded, and nothing waits. Run `npm test` in the repository
// root.
//
// Which emails count is tested in feed-rules.test.mjs, and the same failure
// with the real reader under it, its retries and the local cache, in
// feed-cache.test.mjs, for a feed and for a graphic.
//
// This file is not part of the site's build.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, mock, test } from 'node:test';

import { readAnnouncements } from '../src/data/announcements.ts';
import { ANNOUNCEMENT_FEED_URL } from '../src/data/feed-rules.ts';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

const graphicUrl = (name) => `https://mcusercontent.com/example/images/${name}.png`;
/** A newsletter as Mailchimp lays it out: a logo, then the graphics under their heading, each over its paragraph. */
const newsletter = (...names) =>
  `<img src="${graphicUrl('logo')}" width="564"><h1>ANNOUNCEMENTS</h1>${names
    .map((name) => `<img src="${graphicUrl(name)}" width="564"><p>About the ${name}.</p>`)
    .join('')}`;
const item = (slug, date, html) =>
  `<item><title>Newsletter ${slug}</title><link>https://mailchi.mp/example/${slug}</link>${
    html === undefined ? '' : `<description><![CDATA[${html}]]></description>`
  }<pubDate>${date}</pubDate></item>`;
const rss = (...items) => `<rss><channel>${items.join('')}</channel></rss>`;

const OLDER = item('dec-2', 'Wed, 02 Dec 2026 19:00:00 +0000', newsletter('bake-sale'));
const withNewest = (html) => rss(OLDER, item('dec-9', 'Wed, 09 Dec 2026 19:00:00 +0000', html));
const RECENT = [
  { title: 'Newsletter dec-9', href: 'https://mailchi.mp/example/dec-9', datetime: '2026-12-09T19:00:00.000Z', dateLabel: 'Wednesday, Dec 9' },
  { title: 'Newsletter dec-2', href: 'https://mailchi.mp/example/dec-2', datetime: '2026-12-02T19:00:00.000Z', dateLabel: 'Wednesday, Dec 2' },
];

/** Stands in for the download and Sharp: one small file for each graphic, named after it. */
async function prepare(url) {
  const name = `${url.match(/([\w-]+)\.png$/)[1]}-480.webp`;
  return {
    src: `/announcement-graphics/${name}`,
    srcset: `/announcement-graphics/${name} 480w`,
    width: 480,
    height: 270,
    files: new Map([[name, Buffer.from(name)]]),
  };
}
const outage = new Error('HTTP 503');
const down = async () => {
  throw outage;
};
const NEWEST = 'https://mailchi.mp/example/dec-9';
const GRAPHICS_STOP = 'The build stops here, so that a site without the announcement graphics is not deployed over one that has them.';

let warnings;
beforeEach(() => {
  mock.restoreAll();
  warnings = [];
  mock.method(console, 'warn', (message) => warnings.push(String(message)));
});

describe('a build without the announcements feed fails', () => {
  test('a feed that cannot be read rejects, and says why', async () => {
    const prepared = mock.fn(prepare);
    await assert.rejects(readAnnouncements({ readFeed: down, prepare: prepared }), (err) => {
      assert.equal(
        err.message,
        `[announcements] The Mailchimp archive feed could not be read (Error: HTTP 503). The build stops here, so that a site with no announcements is not deployed over one that has them. Build again once ${ANNOUNCEMENT_FEED_URL} answers.`,
      );
      assert.equal(err.cause, outage);
      return true;
    });
    assert.equal(prepared.mock.callCount(), 0);
  });

  test('a feed with no church email in it rejects: it is never an empty list', async () => {
    for (const body of [
      rss(),
      // An item that links somewhere other than Mailchimp does not count, so this feed has none.
      rss('<item><title>Newsletter</title><link>https://example.com/dec-9</link><pubDate>Wed, 09 Dec 2026 19:00:00 +0000</pubDate></item>'),
      // An error page sent as a success, and nothing at all.
      '<html>Sorry</html>',
      '',
    ]) {
      await assert.rejects(
        readAnnouncements({ readFeed: async () => body, prepare }),
        /^Error: \[announcements\] The Mailchimp archive feed was read, but nothing in it counts as a church email .* The build stops here/,
        body,
      );
    }
  });

  // A page that caught the error, or a reader that did, would bring back the card with only the archive link.
  test('nothing between the feed and the pages catches the failure', () => {
    const reader = source('../src/data/announcements.ts');
    assert.equal(reader.match(/loaded \?\?= readAnnouncements\(\)/g).length, 2);
    for (const path of ['../src/pages/index.astro', '../src/pages/this-week.astro']) {
      assert.doesNotMatch(source(path).split('\n---')[0], /\bcatch\b|\.then\(/, path);
    }
    assert.doesNotMatch(source('../src/pages/announcement-graphics/[file].webp.ts'), /\bcatch\b|\.then\(/);
  });
});

describe('a build without the newest email’s graphics fails', () => {
  test('the feed is read from the archive’s address, and the newest email’s graphics prepared', async () => {
    const asked = [];
    const { recent, graphics, files } = await readAnnouncements({
      readFeed: async (...args) => {
        asked.push(args);
        return withNewest(newsletter('christmas-service', 'potluck'));
      },
      prepare,
    });
    assert.deepEqual(asked, [[ANNOUNCEMENT_FEED_URL, 'announcements']]);
    assert.deepEqual(recent, RECENT);
    // Only the newest email's, and not the logo above the heading.
    assert.deepEqual(
      graphics.map(({ alt, src }) => [alt, src]),
      [
        ['About the christmas-service.', '/announcement-graphics/christmas-service-480.webp'],
        ['About the potluck.', '/announcement-graphics/potluck-480.webp'],
      ],
    );
    assert.deepEqual([...files.keys()], ['christmas-service-480.webp', 'potluck-480.webp']);
    assert.deepEqual(warnings, []);
  });

  test('a newest email with no announcement graphics rejects, and says which email', async () => {
    const prepared = mock.fn(prepare);
    await assert.rejects(
      readAnnouncements({ readFeed: async () => withNewest('<p>The service is at 2 PM this Sunday.</p>'), prepare: prepared }),
      (err) => {
        assert.equal(
          err.message,
          `[announcements] The newest church email (${NEWEST}) has no announcement graphics: no picture under an “Announcements” heading (the rules are at the top of src/data/newsletter.ts). ${GRAPHICS_STOP} Every build fails until the newest church email has one.`,
        );
        return true;
      },
    );
    assert.equal(prepared.mock.callCount(), 0);
    // It is an error, not a warning with the build going on.
    assert.deepEqual(warnings, []);
  });

  // The email before it has a graphic, and that is no help: the site shows the newest email's or fails.
  test('every way of having no graphics rejects: it is never an empty list, nor an older email’s graphics', async () => {
    for (const [name, html] of Object.entries({
      // The feed does not carry this one, so its web page is read, and that is empty too.
      'an empty email': '',
      'pictures, but no Announcements heading': `<h1>MINISTRY SPOTLIGHT</h1><img src="${graphicUrl('retreat')}" width="564">`,
      'the heading with nothing under it': `<img src="${graphicUrl('logo')}" width="564"><h1>ANNOUNCEMENTS</h1><p>None this week.</p>`,
      'only an icon and a picture from another site under it': `<h1>ANNOUNCEMENTS</h1><img src="${graphicUrl('icon')}" width="24"><img src="https://example.com/photo.png" width="564">`,
    })) {
      const prepared = mock.fn(prepare);
      await assert.rejects(
        readAnnouncements({ readFeed: async (url) => (url === NEWEST ? '' : withNewest(html)), prepare: prepared }),
        /^Error: \[announcements\] The newest church email \(https:\/\/mailchi\.mp\/example\/dec-9\) has no announcement graphics: .* The build stops here/,
        name,
      );
      assert.equal(prepared.mock.callCount(), 0, name);
    }
  });

  test('one graphic that cannot be downloaded or prepared rejects, and names it: it is not left out', async () => {
    const tried = [];
    await assert.rejects(
      readAnnouncements({
        readFeed: async () => withNewest(newsletter('christmas-service', 'potluck', 'retreat')),
        prepare: (url, label) => {
          tried.push(url);
          return url === graphicUrl('potluck') ? down() : prepare(url, label);
        },
      }),
      (err) => {
        assert.equal(
          err.message,
          `[announcements] 1 of the 3 announcement graphics in the newest church email (${NEWEST}) could not be downloaded or prepared: ${graphicUrl('potluck')} (Error: HTTP 503). ${GRAPHICS_STOP} No graphic is left out so that the others can be shown.`,
        );
        assert.equal(err.cause, outage);
        return true;
      },
    );
    assert.deepEqual(tried, ['christmas-service', 'potluck', 'retreat'].map(graphicUrl));
    assert.deepEqual(warnings, []);
  });

  test('a graphic that is not an image, or not the shape of one, rejects with the reason', async () => {
    const notAGraphic = new Error('2000×40 is not the size or shape of a graphic');
    await assert.rejects(
      readAnnouncements({
        readFeed: async () => withNewest(newsletter('christmas-service', 'divider')),
        prepare: async (url, label) => {
          if (url === graphicUrl('divider')) throw notAGraphic;
          return prepare(url, label);
        },
      }),
      (err) => {
        assert.match(err.message, /^\[announcements\] 1 of the 2 announcement graphics .* could not be downloaded or prepared: \S+\/divider\.png \(Error: 2000×40 is not the size or shape of a graphic\)\. The build stops here/);
        assert.equal(err.cause, notAGraphic);
        return true;
      },
    );
  });

  test('several graphics fail: the error names every one of them', async () => {
    await assert.rejects(readAnnouncements({ readFeed: async () => withNewest(newsletter('christmas-service', 'potluck')), prepare: down }), (err) => {
      assert.equal(
        err.message,
        `[announcements] 2 of the 2 announcement graphics in the newest church email (${NEWEST}) could not be downloaded or prepared: ${graphicUrl('christmas-service')} (Error: HTTP 503); ${graphicUrl('potluck')} (Error: HTTP 503). ${GRAPHICS_STOP} No graphic is left out so that the others can be shown.`,
      );
      assert.ok(err.cause instanceof AggregateError);
      assert.deepEqual(err.cause.errors, [outage, outage]);
      return true;
    });
    assert.deepEqual(warnings, []);
  });

  test('a graphic that is slow to fail is waited for, and nothing is left running', async () => {
    let settled = 0;
    const slow = async (url, label) => {
      // The first fails at once; the second is still being prepared then, and fails later.
      if (url === graphicUrl('potluck')) await new Promise((resolve) => setImmediate(resolve));
      settled++;
      return url === graphicUrl('retreat') ? prepare(url, label) : down();
    };
    await assert.rejects(
      readAnnouncements({ readFeed: async () => withNewest(newsletter('christmas-service', 'potluck', 'retreat')), prepare: slow }),
      /^Error: \[announcements\] 2 of the 3 announcement graphics .*christmas-service\.png \(Error: HTTP 503\); \S+potluck\.png \(Error: HTTP 503\)\./,
    );
    assert.equal(settled, 3);
  });

  test('an email the feed does not carry is read from its web page, and that page being down rejects too', async () => {
    const feed = rss(OLDER, item('dec-9', 'Wed, 09 Dec 2026 19:00:00 +0000'));

    const read = await readAnnouncements({
      readFeed: async (url) => (url === NEWEST ? newsletter('christmas-service') : feed),
      prepare,
    });
    assert.deepEqual(read.recent, RECENT);
    assert.equal(read.graphics.length, 1);

    const asked = [];
    const prepared = mock.fn(prepare);
    await assert.rejects(
      readAnnouncements({
        readFeed: async (url) => {
          asked.push(url);
          return url === NEWEST ? down() : feed;
        },
        prepare: prepared,
      }),
      (err) => {
        assert.equal(
          err.message,
          `[announcements] The feed does not carry the newest church email, and its web page could not be read (Error: HTTP 503). ${GRAPHICS_STOP} Build again once ${NEWEST} answers.`,
        );
        assert.equal(err.cause, outage);
        return true;
      },
    );
    assert.deepEqual(asked, [ANNOUNCEMENT_FEED_URL, NEWEST]);
    assert.equal(prepared.mock.callCount(), 0);
  });

  // The excluded name is written in excluded-name.mjs and nowhere else, tests included, so this
  // reads the rule instead of trying it: a graphic that mentions the name is left out before the
  // graphics are counted, so an email with no other graphic fails the build like one with none.
  test('graphics are counted after those that mention the excluded name are left out', () => {
    const reader = source('../src/data/announcements.ts');
    assert.match(
      reader,
      /const found = all\.filter\(\(graphic\) => !mentionsExcludedName\(graphic\.context\)\);\s*if \(found\.length === 0\) \{[\s\S]*?throw new Error\(/,
    );
    assert.match(reader, /found\.map\(\(graphic\) => prepare\(graphic\.src, 'announcements'\)\)/);
  });

  // The reader once caught these failures and went on with fewer graphics, or with none and a list of emails.
  test('nothing in the reader catches a graphic’s failure and goes on', () => {
    const reader = source('../src/data/announcements.ts');
    assert.doesNotMatch(reader, /graphics: \[\]/);
    // Each catch there is turns the failure into the error that stops the build.
    const catches = reader.split(/\bcatch \(err\) \{/).slice(1);
    assert.equal(catches.length, 2);
    for (const after of catches) assert.match(after, /^\s*throw new Error\(/);
  });
});
