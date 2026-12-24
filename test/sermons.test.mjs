// Tests for how the pages show a sermon recording (src/data/sermons.ts): the
// sermon's title where the video's title gives one, and "Sunday Service"
// where it does not. And for what a build does without the sermons: it fails.
// No dependencies and no network: run `npm test` in the repository root.
//
// Which videos count, and how a sermon's title is read from a video's, is
// tested in feed-rules.test.mjs and through the Worker
// (workers/monthly-rebuild/test/rebuild.test.js). The same failure with the
// real reader under it, its retries and the local cache, is tested in
// feed-cache.test.mjs.
//
// This file is not part of the site's build.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { SERMON_FEED_URL } from '../src/data/feed-rules.ts';
import { readSermons, sermonsInFeed } from '../src/data/sermons.ts';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

// Tuesday, December 22, 2026, so a service on Sunday the 20th is in the past.
const now = new Date(Date.UTC(2026, 11, 22, 20, 37));
const entry = (id, title) =>
  `<entry><yt:videoId>${id}</yt:videoId><title>${title}</title><published>2026-12-21T02:00:00+00:00</published><media:group><media:title>${title}</media:title><media:description></media:description></media:group></entry>`;
const feed = (...entries) => `<feed><title>Channel</title>${entries.map(([id, title]) => entry(id, title)).join('')}</feed>`;
const shown = (title) => sermonsInFeed(feed(['aaaaaaaaaaa', title]), now)[0];

describe('how a sermon recording is shown', () => {
  test('a video with only the date is "Sunday Service", with everything as it was before sermon titles', () => {
    assert.deepEqual(shown('2026-12-20 Sunday Service'), {
      title: 'Sunday Service',
      date: '2026-12-20',
      dateLabel: 'Sunday, Dec 20, 2026',
      shortDateLabel: 'Dec 20',
      watchUrl: 'https://www.youtube.com/watch?v=aaaaaaaaaaa',
      embedUrl: 'https://www.youtube-nocookie.com/embed/aaaaaaaaaaa',
      thumbnailUrl: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg',
      largeThumbnailUrl: 'https://i.ytimg.com/vi/aaaaaaaaaaa/maxresdefault.jpg',
    });
  });

  test('a video with the sermon’s title is shown by that title, and nothing else changes', () => {
    const titled = shown('2026-12-20 Sunday Service | Advent - Sent to bring us home');
    assert.equal(titled.title, 'Advent - Sent to bring us home');
    assert.deepEqual({ ...titled, title: 'Sunday Service' }, shown('2026-12-20 Sunday Service'));
  });

  test('"Sunday Service" is the title whenever the video gives none', () => {
    for (const title of [
      '2026-12-20 Sunday Service |',
      '2026-12-20 Sunday Service |   ',
      '2026-12-20 Sunday Service | -',
      '2026-12-20 Sunday Service (fixed audio)',
      '2026-12-20 Sunday Service (fixed audio) | Advent',
      '2026-12-20 sunday service',
    ]) {
      assert.equal(shown(title).title, 'Sunday Service', title);
    }
  });

  test('a sermon title is taken whole and trimmed, with its character references decoded', () => {
    assert.equal(shown('2026-12-20 Sunday Service  |  Grace &amp; Truth | Part 2 ').title, 'Grace & Truth | Part 2');
  });

  test('a playlist with old and new titles: each recording gets its own, newest service first', () => {
    const sermons = sermonsInFeed(
      feed(
        ['aaaaaaaaaaa', '2026-12-06 Sunday Service'],
        ['bbbbbbbbbbb', '2026-12-20 Sunday Service | Advent - Sent to bring us home'],
        ['ccccccccccc', '2026-12-13 Christmas Presentation'],
        ['ddddddddddd', '2026-12-13 Sunday Service (fixed audio)'],
        ['eeeeeeeeeee', '2025 VBS: Magnified'],
      ),
      now,
    );
    assert.deepEqual(
      sermons.map((sermon) => [sermon.dateLabel, sermon.title, sermon.watchUrl.slice(-11)]),
      [
        ['Sunday, Dec 20, 2026', 'Advent - Sent to bring us home', 'bbbbbbbbbbb'],
        ['Sunday, Dec 13, 2026', 'Sunday Service', 'ddddddddddd'],
        ['Sunday, Dec 6, 2026', 'Sunday Service', 'aaaaaaaaaaa'],
      ],
    );
  });

  test('a feed with no sermon, or nothing that is a feed, gives nothing', () => {
    assert.deepEqual(sermonsInFeed(feed(['aaaaaaaaaaa', 'Christ Central East Bay Live Stream']), now), []);
    assert.deepEqual(sermonsInFeed('<html>Sorry</html>', now), []);
  });
});

describe('a build without the sermons fails', () => {
  // Dated well before any day the tests run on, so these count whatever today is.
  const read = feed(['aaaaaaaaaaa', '2026-11-29 Sunday Service'], ['bbbbbbbbbbb', '2026-12-06 Sunday Service | Advent']);

  test('the feed is read from the playlist’s address, and its sermons returned', async () => {
    const asked = [];
    const sermons = await readSermons(async (...args) => {
      asked.push(args);
      return read;
    });
    assert.deepEqual(asked, [[SERMON_FEED_URL, 'sermons']]);
    assert.deepEqual(
      sermons.map((sermon) => [sermon.date, sermon.title]),
      [
        ['2026-12-06', 'Advent'],
        ['2026-11-29', 'Sunday Service'],
      ],
    );
  });

  test('a feed that cannot be read rejects, and says why', async () => {
    const outage = new Error('HTTP 503');
    await assert.rejects(
      readSermons(async () => {
        throw outage;
      }),
      (err) => {
        assert.equal(
          err.message,
          `[sermons] The YouTube playlist feed could not be read (Error: HTTP 503). The build stops here, so that a site with no sermons is not deployed over one that has them. Build again once ${SERMON_FEED_URL} answers.`,
        );
        assert.equal(err.cause, outage);
        return true;
      },
    );
  });

  test('a feed with no sermon recording in it rejects: it is never an empty list', async () => {
    for (const body of [
      feed(['aaaaaaaaaaa', 'Christ Central East Bay Live Stream'], ['bbbbbbbbbbb', '2025 VBS: Magnified']),
      feed(),
      // An error page sent as a success, and nothing at all.
      '<html>Sorry</html>',
      '',
    ]) {
      await assert.rejects(
        readSermons(async () => body),
        /^Error: \[sermons\] The YouTube playlist feed was read, but no video in it counts as a sermon recording .* The build stops here/,
        body,
      );
    }
  });

  // A page that caught the error, or a reader that did, would bring back the empty section.
  test('nothing between the feed and the pages catches the failure', () => {
    assert.match(source('../src/data/sermons.ts'), /return \(sermons \?\?= readSermons\(\)\);/);
    for (const path of ['../src/pages/index.astro', '../src/pages/sermons.astro', '../src/pages/this-week.astro']) {
      assert.doesNotMatch(source(path).split('\n---')[0], /\bcatch\b|\.then\(/, path);
    }
  });
});

describe('the sermon’s title reaches the page as text', () => {
  test('markup in a title is carried as characters, not as tags', () => {
    const title = shown('2026-12-20 Sunday Service | &lt;img src=x onerror=alert(1)&gt; &amp;amp; Advent').title;
    assert.equal(title, '<img src=x onerror=alert(1)> &amp; Advent');
  });

  // Astro escapes {…} in text and in attributes. set:html, a <Fragment> of raw
  // HTML, or innerHTML in the player's script would not.
  test('the card and the Sermons page write it with {…}, never as HTML', () => {
    for (const path of ['../src/components/LatestSermon.astro', '../src/pages/sermons.astro']) {
      const file = source(path);
      assert.match(file, /\{sermon\.title\}/, path);
      assert.doesNotMatch(file, /set:html|set:text|innerHTML|insertAdjacentHTML|document\.write/, path);
    }
  });
});
