// Tests for what the build makes of the Mailchimp archive feed
// (src/data/announcements.ts): a build without the feed fails, and a build
// without the newest email's graphics does not. No network: the feed and the
// graphics are handed in, so nothing is fetched, saved or re-encoded. Run
// `npm test` in the repository root.
//
// Which emails count is tested in feed-rules.test.mjs, and the same failure
// with the real reader under it, its retries and the local cache, in
// feed-cache.test.mjs.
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

describe('a build without the graphics does not fail', () => {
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

  test('a newest email with no announcement graphics: the recent emails, and no graphics', async () => {
    const prepared = mock.fn(prepare);
    const result = await readAnnouncements({ readFeed: async () => withNewest('<p>The service is at 2 PM this Sunday.</p>'), prepare: prepared });
    assert.deepEqual(result, { recent: RECENT, graphics: [], files: new Map() });
    assert.equal(prepared.mock.callCount(), 0);
    assert.match(warnings.at(-1), /^\[announcements\] No graphics to show; listing the recent emails instead \(Error: no announcement graphics found/);
  });

  test('no graphic could be downloaded or prepared: the recent emails, and no graphics', async () => {
    const result = await readAnnouncements({ readFeed: async () => withNewest(newsletter('christmas-service', 'potluck')), prepare: down });
    assert.deepEqual(result, { recent: RECENT, graphics: [], files: new Map() });
    assert.equal(warnings.filter((warning) => /Leaving out the graphic \S+ \(Error: HTTP 503\)/.test(warning)).length, 2);
    assert.match(warnings.at(-1), /No graphics to show; listing the recent emails instead/);
  });

  test('one graphic fails: it is left out and the others are shown', async () => {
    const { recent, graphics, files } = await readAnnouncements({
      readFeed: async () => withNewest(newsletter('christmas-service', 'potluck', 'retreat')),
      prepare: (url, label) => (url === graphicUrl('potluck') ? down() : prepare(url, label)),
    });
    assert.deepEqual(recent, RECENT);
    assert.deepEqual(
      graphics.map(({ alt }) => alt),
      ['About the christmas-service.', 'About the retreat.'],
    );
    assert.deepEqual([...files.keys()], ['christmas-service-480.webp', 'retreat-480.webp']);
    assert.deepEqual(warnings, [`[announcements] Leaving out the graphic ${graphicUrl('potluck')} (Error: HTTP 503).`]);
  });

  test('an email the feed does not carry is read from its web page, and that page being down is no failure either', async () => {
    const feed = rss(OLDER, item('dec-9', 'Wed, 09 Dec 2026 19:00:00 +0000'));
    const page = 'https://mailchi.mp/example/dec-9';

    const read = await readAnnouncements({
      readFeed: async (url) => (url === page ? newsletter('christmas-service') : feed),
      prepare,
    });
    assert.deepEqual(read.recent, RECENT);
    assert.equal(read.graphics.length, 1);

    const asked = [];
    const result = await readAnnouncements({
      readFeed: async (url) => {
        asked.push(url);
        return url === page ? down() : feed;
      },
      prepare,
    });
    assert.deepEqual(asked, [ANNOUNCEMENT_FEED_URL, page]);
    assert.deepEqual(result, { recent: RECENT, graphics: [], files: new Map() });
    assert.match(warnings.at(-1), /No graphics to show; listing the recent emails instead \(Error: HTTP 503\)/);
  });
});
