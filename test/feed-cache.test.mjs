// Tests for the local download cache (src/data/feed-cache.ts) and the readers
// that use it (src/data/feed.ts). No dependencies: run `npm test` in the
// repository root. fetch is replaced with a stub, so nothing here touches the
// network, and the cache is made in a temporary folder, not in node_modules/.
// The pauses between the tries of a failed read are replaced too (`quick`), so
// nothing here waits.
//
// The last group is what those rules are for: a build while a feed is down
// fails, in CI and in production, and a developer's machine builds from the
// copy it saved.
//
// This file is not part of the site's build.

import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, mock, test } from 'node:test';

import { CACHE_DIRECTORY, cacheDirectory, readCached, writeCached } from '../src/data/feed-cache.ts';
import { readAnnouncements } from '../src/data/announcements.ts';
import { fetchFeed, fetchFile } from '../src/data/feed.ts';
import { ANNOUNCEMENT_FEED_URL, SERMON_FEED_URL } from '../src/data/feed-rules.ts';
import { readSermons } from '../src/data/sermons.ts';

const GRAPHIC = 'https://mcusercontent.com/example/images/graphic.png';
const FEED = 'https://www.youtube.com/feeds/videos.xml?playlist_id=example';
// The start of a PNG file, and enough after it to tell a whole copy from a cut one.
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(4096, 7)]);
const CI_ENVIRONMENTS = {
  'Cloudflare Workers Builds': { CI: 'true', WORKERS_CI: '1', WORKERS_CI_BRANCH: 'main' },
  'GitHub Actions': { CI: 'true', GITHUB_ACTIONS: 'true' },
};

// The cache folder is found from the working directory, so each test gets an empty one.
const startedIn = process.cwd();
const scratch = await mkdtemp(path.join(tmpdir(), 'feed-cache-test-'));
after(async () => {
  process.chdir(startedIn);
  await rm(scratch, { recursive: true, force: true });
});

let directory;
let warnings;
// How long each pause between tries would have been, in milliseconds.
let pauses;
/** Passed to every read that fails, so that its pauses are recorded and not waited out. */
const quick = { pause: async (ms) => void pauses.push(ms) };
beforeEach(async () => {
  mock.restoreAll();
  // `npm test` also runs on CI, where these are set.
  for (const name of ['CI', 'WORKERS_CI', 'GITHUB_ACTIONS', 'FEED_CACHE']) delete process.env[name];
  process.chdir(await mkdtemp(path.join(scratch, 'root-')));
  directory = path.resolve(CACHE_DIRECTORY);
  warnings = [];
  pauses = [];
  mock.method(console, 'warn', (message) => warnings.push(String(message)));
  mock.method(console, 'info', () => {});
});

/** Replaces fetch with one that answers every read the same way. Returns the mock, for its call count. */
function answer(body, { status = 200, type = 'image/png' } = {}) {
  return mock.method(globalThis, 'fetch', async () => new Response(body, { status, headers: { 'content-type': type } }));
}

/** Replaces fetch with one that gives each read the next answer, and the last answer from then on. */
function answerInTurn(...answers) {
  let reads = 0;
  return mock.method(globalThis, 'fetch', async () => {
    const next = answers[Math.min(reads++, answers.length - 1)];
    if (next instanceof Error) throw next;
    const { body, status = 200, type = 'text/xml' } = next;
    return new Response(body, { status, headers: { 'content-type': type } });
  });
}
const DOWN = { body: 'Service Unavailable', status: 503, type: 'text/html' };
// The pauses after each failed try: a developer's machine makes three tries, and a CI or production build six.
const LOCAL_PAUSES = [2000, 5000];
const UNATTENDED_PAUSES = [2000, 5000, 15000, 30000, 60000];
const UNATTENDED = { ...CI_ENVIRONMENTS, 'FEED_CACHE=off': { FEED_CACHE: 'off' } };

const cacheFiles = () => readdir(directory).then((names) => names.sort(), () => []);
const cacheFile = async (extension) => path.join(directory, (await cacheFiles()).find((name) => name.endsWith(extension)));

describe('where the cache is, and when there is none', () => {
  test('a local build keeps it in node_modules/.cache/, which Git ignores', () => {
    assert.equal(cacheDirectory({}), path.resolve('node_modules/.cache/cceb-feeds'));
    assert.equal(cacheDirectory({ NODE_ENV: 'production', FEED_CACHE: '' }), directory);
  });

  test('a CI or production build has none', () => {
    for (const [name, env] of Object.entries(CI_ENVIRONMENTS)) {
      assert.equal(cacheDirectory(env), null, name);
      // Each variable is enough alone, and nothing can switch the cache back on.
      for (const [key, value] of Object.entries(env)) {
        if (key !== 'WORKERS_CI_BRANCH') assert.equal(cacheDirectory({ [key]: value, FEED_CACHE: 'on' }), null, key);
      }
    }
    // Set to anything at all counts, so that a doubtful build is a live one.
    assert.equal(cacheDirectory({ CI: 'false' }), null);
    assert.equal(cacheDirectory({ CI: '1' }), null);
  });

  test('FEED_CACHE=off bypasses it', () => {
    for (const value of ['off', 'OFF', ' off ', '0', 'false']) assert.equal(cacheDirectory({ FEED_CACHE: value }), null, value);
    assert.equal(cacheDirectory({ FEED_CACHE: 'on' }), directory);
  });
});

describe('graphics', () => {
  test('a miss downloads the file and saves the bytes as they came; a hit does not download', async () => {
    const fetch = answer(PNG);
    assert.deepEqual(await fetchFile(GRAPHIC, 'test'), PNG);
    assert.equal(fetch.mock.callCount(), 1);

    const names = await cacheFiles();
    assert.equal(names.length, 2);
    assert.match(names[0], /^[0-9a-f]{32}\.body$/);
    assert.match(names[1], /^[0-9a-f]{32}\.json$/);
    assert.deepEqual(await readFile(path.join(directory, names[0])), PNG);
    const note = JSON.parse(await readFile(path.join(directory, names[1]), 'utf8'));
    assert.equal(note.url, GRAPHIC);
    assert.equal(note.bytes, PNG.length);

    assert.deepEqual(await fetchFile(GRAPHIC, 'test'), PNG);
    assert.deepEqual(await fetchFile(GRAPHIC, 'test'), PNG);
    assert.equal(fetch.mock.callCount(), 1);
  });

  test('another address is another file', async () => {
    const fetch = answer(PNG);
    await fetchFile(GRAPHIC, 'test');
    await fetchFile(GRAPHIC.replace('graphic', 'next-week'), 'test');
    assert.equal(fetch.mock.callCount(), 2);
    assert.equal((await cacheFiles()).length, 4);
  });

  test('a cut, empty, changed or missing copy is downloaded again and replaced', async () => {
    const fetch = answer(PNG);
    await fetchFile(GRAPHIC, 'test');
    const body = await cacheFile('.body');
    const note = await cacheFile('.json');
    const goodNote = await readFile(note);

    const damage = {
      cut: () => writeFile(body, PNG.subarray(0, 100)),
      empty: () => writeFile(body, ''),
      changed: () => writeFile(body, Buffer.alloc(PNG.length, 1)),
      'body missing': () => rm(body),
      'note missing': () => rm(note),
      'note unreadable': () => writeFile(note, goodNote.subarray(0, 20)),
    };
    let downloads = 1;
    for (const [name, apply] of Object.entries(damage)) {
      await apply();
      assert.equal(await readCached(directory, GRAPHIC), null, name);
      assert.deepEqual(await fetchFile(GRAPHIC, 'test'), PNG, name);
      assert.equal(fetch.mock.callCount(), ++downloads, name);
      // Whole again, so the next read is a hit.
      assert.deepEqual(await readFile(body), PNG, name);
      assert.deepEqual(await fetchFile(GRAPHIC, 'test'), PNG, name);
      assert.equal(fetch.mock.callCount(), downloads, name);
    }
  });

  test('only an image that was read successfully is saved', async () => {
    // An error page sent with status 200 is returned to the caller, as before, but not kept.
    answer('<html>Sorry</html>', { type: 'text/html; charset=utf-8' });
    assert.equal((await fetchFile(GRAPHIC, 'test')).toString(), '<html>Sorry</html>');
    answer('', { type: 'image/png' });
    assert.equal((await fetchFile(GRAPHIC, 'test')).length, 0);
    answer(PNG, { status: 503 });
    await assert.rejects(fetchFile(GRAPHIC, 'test', quick), /HTTP 503/);
    assert.deepEqual(await cacheFiles(), []);
  });

  test('a write leaves no temporary files, and clears out what is 30 days old', async () => {
    await writeCached(directory, 'https://example.com/old.png', PNG);
    const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    for (const name of await cacheFiles()) await utimes(path.join(directory, name), old, old);
    await writeFile(path.join(directory, 'left-behind.tmp'), 'x');
    await utimes(path.join(directory, 'left-behind.tmp'), old, old);

    await Promise.all([1, 2, 3].map((n) => writeCached(directory, `https://example.com/${n}.png`, PNG)));
    const names = await cacheFiles();
    assert.equal(names.length, 6);
    assert.ok(names.every((name) => /^[0-9a-f]{32}\.(body|json)$/.test(name)), names.join(' '));
    assert.equal(await readCached(directory, 'https://example.com/old.png'), null);
    assert.deepEqual((await readCached(directory, 'https://example.com/2.png')).data, PNG);
  });
});

describe('feeds', () => {
  test('a feed is always read live, and the last good copy answers only when that fails', async () => {
    const first = answer('<feed>Sunday</feed>', { type: 'text/xml' });
    assert.equal(await fetchFeed(FEED, 'test'), '<feed>Sunday</feed>');
    assert.equal(await fetchFeed(FEED, 'test'), '<feed>Sunday</feed>');
    assert.equal(first.mock.callCount(), 2);

    // Newer content replaces the copy.
    mock.restoreAll();
    answer('<feed>Wednesday</feed>', { type: 'text/xml' });
    assert.equal(await fetchFeed(FEED, 'test'), '<feed>Wednesday</feed>');

    // Saved three hours ago, then the feed goes down.
    const note = await cacheFile('.json');
    const saved = JSON.parse(await readFile(note, 'utf8'));
    await writeFile(note, JSON.stringify({ ...saved, savedAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString() }));
    mock.restoreAll();
    mock.method(console, 'warn', (message) => warnings.push(String(message)));
    const down = answer('Service Unavailable', { status: 503, type: 'text/html' });
    assert.equal(await fetchFeed(FEED, 'sermons', quick), '<feed>Wednesday</feed>');
    // All three tries were made first.
    assert.equal(down.mock.callCount(), 3);
    assert.match(warnings.at(-1), /^\[sermons\] Read of \S+ failed \(Error: HTTP 503\); using the copy read 3 hours ago, from node_modules\/\.cache\/cceb-feeds\/\.$/);

    // The outage did not replace the copy with its error page.
    assert.equal((await readCached(directory, FEED)).data.toString(), '<feed>Wednesday</feed>');
  });

  test('a failed read with no copy fails, which is what fails the build', async () => {
    answer('Service Unavailable', { status: 503, type: 'text/html' });
    await assert.rejects(fetchFeed(FEED, 'test', quick), /HTTP 503/);
    mock.method(globalThis, 'fetch', async () => {
      throw new TypeError('fetch failed');
    });
    await assert.rejects(fetchFeed(FEED, 'test', quick), /fetch failed/);
    assert.deepEqual(await cacheFiles(), []);
  });

  test('a damaged copy is not used', async () => {
    answer('<feed>Sunday</feed>', { type: 'text/xml' });
    await fetchFeed(FEED, 'test');
    await writeFile(await cacheFile('.body'), '<feed>Sun');
    answer('Service Unavailable', { status: 503, type: 'text/html' });
    await assert.rejects(fetchFeed(FEED, 'test', quick), /HTTP 503/);
  });
});

describe('a read that fails is tried again', () => {
  test('a feed that answers on the second try, or the third, is read', async () => {
    const second = answerInTurn(DOWN, { body: '<feed>Sunday</feed>' });
    assert.equal(await fetchFeed(FEED, 'sermons', quick), '<feed>Sunday</feed>');
    assert.equal(second.mock.callCount(), 2);
    assert.deepEqual(pauses, [2000]);
    assert.deepEqual(warnings, [`[sermons] Read of ${FEED} failed (Error: HTTP 503); trying again in 2 s.`]);

    pauses = [];
    const third = answerInTurn(DOWN, new TypeError('fetch failed'), { body: '<feed>Wednesday</feed>' });
    assert.equal(await fetchFeed(FEED, 'sermons', quick), '<feed>Wednesday</feed>');
    assert.equal(third.mock.callCount(), 3);
    assert.deepEqual(pauses, LOCAL_PAUSES);
    assert.match(warnings.at(-1), /failed \(TypeError: fetch failed\); trying again in 5 s\.$/);
    // What was read in the end is what is saved.
    assert.equal((await readCached(directory, FEED)).data.toString(), '<feed>Wednesday</feed>');
  });

  test('a feed that answers at once is read once, with no pause', async () => {
    const fetch = answerInTurn({ body: '<feed>Sunday</feed>' });
    assert.equal(await fetchFeed(FEED, 'sermons', quick), '<feed>Sunday</feed>');
    assert.equal(fetch.mock.callCount(), 1);
    assert.deepEqual(pauses, []);
    assert.deepEqual(warnings, []);
  });

  test('on a developer’s machine, after three tries with no saved copy, the last error is thrown', async () => {
    const fetch = answerInTurn(DOWN, DOWN, { body: 'Bad Gateway', status: 502 }, { body: '<feed>Too late</feed>' });
    await assert.rejects(fetchFeed(FEED, 'sermons', quick), /^Error: HTTP 502$/);
    // Three tries and two pauses: there is no pause after the last try, and no fourth.
    assert.equal(fetch.mock.callCount(), 3);
    assert.deepEqual(pauses, LOCAL_PAUSES);
    assert.equal(warnings.length, 2);
  });

  // Nothing stands in for a feed there, so a build waits out a spell of bad answers before it gives up.
  for (const [name, env] of Object.entries(UNATTENDED)) {
    test(`${name}: six tries, over about two minutes`, async () => {
      Object.assign(process.env, env);
      const fetch = answerInTurn(DOWN, DOWN, DOWN, DOWN, DOWN, { body: 'Bad Gateway', status: 502 }, { body: '<feed>Too late</feed>' });
      await assert.rejects(fetchFeed(FEED, 'sermons', quick), /^Error: HTTP 502$/);
      assert.equal(fetch.mock.callCount(), 6);
      assert.deepEqual(pauses, UNATTENDED_PAUSES);
      assert.equal(pauses.reduce((sum, ms) => sum + ms), 112000);
      assert.match(warnings.at(-1), /trying again in 60 s\.$/);
    });
  }

  test('a try that stalls counts as failed', async () => {
    process.env.FEED_CACHE = 'off';
    let reads = 0;
    mock.method(globalThis, 'fetch', async (url, { signal }) => {
      // Each try has its own time limit; the first here has already run out.
      assert.ok(signal instanceof AbortSignal);
      if (reads++ === 0) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      return new Response('<feed>Sunday</feed>');
    });
    assert.equal(await fetchFeed(FEED, 'sermons', quick), '<feed>Sunday</feed>');
    assert.deepEqual(pauses, [2000]);
  });

  test('a graphic is tried three times too', async () => {
    const second = answerInTurn(DOWN, { body: PNG, type: 'image/png' });
    assert.deepEqual(await fetchFile(GRAPHIC, 'announcements', quick), PNG);
    assert.equal(second.mock.callCount(), 2);

    pauses = [];
    const down = answerInTurn(DOWN);
    await assert.rejects(fetchFile(GRAPHIC.replace('graphic', 'gone'), 'announcements', quick), /HTTP 503/);
    assert.equal(down.mock.callCount(), 3);
    assert.deepEqual(pauses, LOCAL_PAUSES);
  });
});

describe('a CI or production build', () => {
  for (const [name, env] of Object.entries(CI_ENVIRONMENTS)) {
    test(`${name} reads everything live and leaves the cache alone`, async () => {
      // A cache from an earlier local build, or one restored by the build system.
      answer(PNG);
      await fetchFile(GRAPHIC, 'test');
      answer('<feed>Old</feed>', { type: 'text/xml' });
      await fetchFeed(FEED, 'test');
      const before = await Promise.all((await cacheFiles()).map((file) => readFile(path.join(directory, file), 'utf8')));
      assert.equal(before.length, 4);

      Object.assign(process.env, env);
      const fetch = answer(PNG);
      await fetchFile(GRAPHIC, 'test');
      await fetchFile(GRAPHIC, 'test');
      await fetchFile(GRAPHIC.replace('graphic', 'new'), 'test');
      assert.equal(fetch.mock.callCount(), 3);
      answer('<feed>New</feed>', { type: 'text/xml' });
      assert.equal(await fetchFeed(FEED, 'test'), '<feed>New</feed>');
      // An outage is an outage: the old copy is not served.
      answer('Service Unavailable', { status: 503, type: 'text/html' });
      await assert.rejects(fetchFeed(FEED, 'test', quick), /HTTP 503/);

      const afterwards = await Promise.all((await cacheFiles()).map((file) => readFile(path.join(directory, file), 'utf8')));
      assert.deepEqual(afterwards, before);
    });
  }

  test('with no cache folder, none is made', async () => {
    Object.assign(process.env, CI_ENVIRONMENTS['Cloudflare Workers Builds']);
    answer(PNG);
    await fetchFile(GRAPHIC, 'test');
    answer('<feed>New</feed>', { type: 'text/xml' });
    await fetchFeed(FEED, 'test');
    assert.deepEqual(await readdir('.'), []);
  });

  test('FEED_CACHE=off does the same on a developer’s machine', async () => {
    process.env.FEED_CACHE = 'off';
    const fetch = answer(PNG);
    await fetchFile(GRAPHIC, 'test');
    await fetchFile(GRAPHIC, 'test');
    assert.equal(fetch.mock.callCount(), 2);
    assert.deepEqual(await readdir('.'), []);
  });
});

describe('a build while a feed is down', () => {
  // The feeds as the build reads them, but without waiting between the tries.
  const readFeed = (url, label) => fetchFeed(url, label, quick);
  // Stands in for Sharp. These tests are about the feeds, so the one graphic is made without a download.
  const prepare = async () => ({ src: '/announcement-graphics/a-480.webp', srcset: '/announcement-graphics/a-480.webp 480w', width: 480, height: 270, files: new Map() });
  const SERMONS = `<feed><entry><yt:videoId>aaaaaaaaaaa</yt:videoId><title>2026-12-06 Sunday Service | Advent</title><published>2026-12-07T02:00:00+00:00</published><media:group><media:description></media:description></media:group></entry></feed>`;
  const EMAILS = `<rss><channel><item><title>Weekly Newsletter</title><link>https://mailchi.mp/example/dec-9</link><description><![CDATA[<h1>ANNOUNCEMENTS</h1><img src="${GRAPHIC}" width="564"><p>Hello</p>]]></description><pubDate>Wed, 09 Dec 2026 19:00:00 +0000</pubDate></item></channel></rss>`;
  /** Replaces fetch with one that answers each address in its own way. */
  const answerEach = (answers) =>
    mock.method(globalThis, 'fetch', async (url) => {
      const { body, status = 200 } = answers[url];
      return new Response(body, { status, headers: { 'content-type': 'text/xml' } });
    });

  for (const [name, env] of Object.entries(UNATTENDED)) {
    test(`${name}: the build fails, whatever an earlier build saved`, async () => {
      answerEach({ [SERMON_FEED_URL]: { body: SERMONS }, [ANNOUNCEMENT_FEED_URL]: { body: EMAILS } });
      assert.equal((await readSermons(readFeed)).length, 1);
      assert.equal((await readAnnouncements({ readFeed, prepare })).newest.href, 'https://mailchi.mp/example/dec-9');
      assert.equal((await cacheFiles()).length, 4);

      Object.assign(process.env, env);
      const down = answerEach({ [SERMON_FEED_URL]: DOWN, [ANNOUNCEMENT_FEED_URL]: DOWN });
      await assert.rejects(readSermons(readFeed), /^Error: \[sermons\] The YouTube playlist feed could not be read \(Error: HTTP 503\)\. The build stops here/);
      assert.equal(down.mock.callCount(), 6);
      await assert.rejects(
        readAnnouncements({ readFeed, prepare }),
        /^Error: \[announcements\] The Mailchimp archive feed could not be read \(Error: HTTP 503\)\. The build stops here/,
      );
      assert.equal(down.mock.callCount(), 12);
    });

    test(`${name}: one feed down is enough, and the other is still read`, async () => {
      Object.assign(process.env, env);
      answerEach({ [SERMON_FEED_URL]: DOWN, [ANNOUNCEMENT_FEED_URL]: { body: EMAILS } });
      await assert.rejects(readSermons(readFeed), /YouTube playlist feed could not be read/);
      assert.equal((await readAnnouncements({ readFeed, prepare })).newest.href, 'https://mailchi.mp/example/dec-9');
    });
  }

  // A build needs the newest email's graphics as it needs the feed. The download is the real one, with its tries.
  for (const [name, env] of Object.entries({ ...CI_ENVIRONMENTS, 'a developer’s machine with nothing saved': {} })) {
    test(`${name}: a graphic that cannot be downloaded fails the build`, async () => {
      Object.assign(process.env, env);
      const fetch = answerEach({ [ANNOUNCEMENT_FEED_URL]: { body: EMAILS }, [GRAPHIC]: DOWN });
      const download = async (url, label) => prepare(await fetchFile(url, label, quick));
      await assert.rejects(
        readAnnouncements({ readFeed, prepare: download }),
        /^Error: \[announcements\] 1 of the 1 announcement graphics in the newest church email \(https:\/\/mailchi\.mp\/example\/dec-9\) could not be downloaded or prepared: https:\/\/mcusercontent\.com\/example\/images\/graphic\.png \(Error: HTTP 503\)\. The build stops here/,
      );
      // The feed once, and the graphic three times, or six.
      const expected = env.CI ? UNATTENDED_PAUSES : LOCAL_PAUSES;
      assert.equal(fetch.mock.callCount(), 1 + expected.length + 1);
      assert.deepEqual(pauses, expected);
    });
  }

  test('a feed that is back by the sixth try does not fail the build', async () => {
    Object.assign(process.env, CI_ENVIRONMENTS['Cloudflare Workers Builds']);
    const fetch = answerInTurn(DOWN, DOWN, DOWN, DOWN, DOWN, { body: SERMONS });
    assert.deepEqual((await readSermons(readFeed)).map((sermon) => sermon.title), ['Advent']);
    assert.equal(fetch.mock.callCount(), 6);
    assert.deepEqual(pauses, UNATTENDED_PAUSES);
  });

  test('on a developer’s machine, the copies an earlier build saved are used', async () => {
    answerEach({ [SERMON_FEED_URL]: { body: SERMONS }, [ANNOUNCEMENT_FEED_URL]: { body: EMAILS } });
    await readSermons(readFeed);
    await readAnnouncements({ readFeed, prepare });

    answerEach({ [SERMON_FEED_URL]: DOWN, [ANNOUNCEMENT_FEED_URL]: DOWN });
    warnings.length = 0;
    assert.deepEqual((await readSermons(readFeed)).map((sermon) => sermon.date), ['2026-12-06']);
    assert.equal((await readAnnouncements({ readFeed, prepare })).newest.href, 'https://mailchi.mp/example/dec-9');
    assert.equal(warnings.filter((warning) => /using the copy read less than a minute ago/.test(warning)).length, 2);
  });

  test('on a developer’s machine with nothing saved, the build fails too', async () => {
    answerEach({ [SERMON_FEED_URL]: DOWN, [ANNOUNCEMENT_FEED_URL]: DOWN });
    await assert.rejects(readSermons(readFeed), /YouTube playlist feed could not be read \(Error: HTTP 503\)/);
    await assert.rejects(readAnnouncements({ readFeed, prepare }), /Mailchimp archive feed could not be read \(Error: HTTP 503\)/);
    assert.deepEqual(await cacheFiles(), []);
  });

  test('a saved copy with nothing usable in it fails the build as the feed itself would', async () => {
    // An error page sent with status 200 was saved as the feed, and then the feed went down.
    answerEach({ [SERMON_FEED_URL]: { body: '<html>Sorry</html>' }, [ANNOUNCEMENT_FEED_URL]: { body: '<html>Sorry</html>' } });
    await assert.rejects(readSermons(readFeed), /no video in it counts as a sermon recording/);
    answerEach({ [SERMON_FEED_URL]: DOWN, [ANNOUNCEMENT_FEED_URL]: DOWN });
    await assert.rejects(readSermons(readFeed), /no video in it counts as a sermon recording/);
  });
});
