// Tests for the local download cache (src/data/feed-cache.ts) and the readers
// that use it (src/data/feed.ts). No dependencies: run `npm test` in the
// repository root. fetch is replaced with a stub, so nothing here touches the
// network, and the cache is made in a temporary folder, not in node_modules/.
//
// This file is not part of the site's build.

import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, mock, test } from 'node:test';

import { CACHE_DIRECTORY, cacheDirectory, readCached, writeCached } from '../src/data/feed-cache.ts';
import { fetchFeed, fetchFile } from '../src/data/feed.ts';

const GRAPHIC = 'https://mcusercontent.com/example/images/graphic.png';
const FEED = 'https://www.youtube.com/feeds/videos.xml?channel_id=example';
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
beforeEach(async () => {
  mock.restoreAll();
  // `npm test` also runs on CI, where these are set.
  for (const name of ['CI', 'WORKERS_CI', 'GITHUB_ACTIONS', 'FEED_CACHE']) delete process.env[name];
  process.chdir(await mkdtemp(path.join(scratch, 'root-')));
  directory = path.resolve(CACHE_DIRECTORY);
  warnings = [];
  mock.method(console, 'warn', (message) => warnings.push(String(message)));
  mock.method(console, 'info', () => {});
});

/** Replaces fetch with one that answers every read the same way. Returns the mock, for its call count. */
function answer(body, { status = 200, type = 'image/png' } = {}) {
  return mock.method(globalThis, 'fetch', async () => new Response(body, { status, headers: { 'content-type': type } }));
}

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
    await assert.rejects(fetchFile(GRAPHIC, 'test'), /HTTP 503/);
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
    assert.equal(await fetchFeed(FEED, 'sermons'), '<feed>Wednesday</feed>');
    // Both attempts were made first.
    assert.equal(down.mock.callCount(), 2);
    assert.match(warnings.at(-1), /^\[sermons\] Read of \S+ failed \(Error: HTTP 503\); using the copy read 3 hours ago, from node_modules\/\.cache\/cceb-feeds\/\.$/);

    // The outage did not replace the copy with its error page.
    assert.equal((await readCached(directory, FEED)).data.toString(), '<feed>Wednesday</feed>');
  });

  test('a failed read with no copy fails as it always did, so the callers fall back', async () => {
    answer('Service Unavailable', { status: 503, type: 'text/html' });
    await assert.rejects(fetchFeed(FEED, 'test'), /HTTP 503/);
    mock.method(globalThis, 'fetch', async () => {
      throw new TypeError('fetch failed');
    });
    await assert.rejects(fetchFeed(FEED, 'test'), /fetch failed/);
    assert.deepEqual(await cacheFiles(), []);
  });

  test('a damaged copy is not used', async () => {
    answer('<feed>Sunday</feed>', { type: 'text/xml' });
    await fetchFeed(FEED, 'test');
    await writeFile(await cacheFile('.body'), '<feed>Sun');
    answer('Service Unavailable', { status: 503, type: 'text/html' });
    await assert.rejects(fetchFeed(FEED, 'test'), /HTTP 503/);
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
      await assert.rejects(fetchFeed(FEED, 'test'), /HTTP 503/);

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
