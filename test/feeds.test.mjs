// Tests for the feed modes (src/data/feed-mode.ts) and for the snapshot in
// src/data/snapshots/. No dependencies: run `npm test` in the repository root.
// fetch is replaced with a stub, so nothing here touches the network.
//
// This file is not part of the site's build.

import '../scripts/resolve-ts.mjs';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { describe, mock, test } from 'node:test';

import { mentionsExcludedName } from '../src/data/excluded-name.mjs';
import { ciMarkers, resolveFeedMode } from '../src/data/feed-mode.ts';

const snapshot = (name) => new URL(`../src/data/snapshots/${name}`, import.meta.url);

describe('feed mode', () => {
  const mode = (env) => resolveFeedMode(env).mode;

  test('a local dev server or build uses the snapshot', () => {
    assert.equal(mode({}), 'snapshot');
    assert.equal(mode({ NODE_ENV: 'production', HOME: '/home/someone' }), 'snapshot');
    assert.equal(mode({ FEEDS: '' }), 'snapshot');
  });

  test('FEEDS chooses the mode', () => {
    assert.equal(mode({ FEEDS: 'live' }), 'live');
    assert.equal(mode({ FEEDS: 'snapshot' }), 'snapshot');
    assert.equal(mode({ FEEDS: ' Live ' }), 'live');
  });

  test('FEEDS set to anything else is an error', () => {
    assert.throws(() => mode({ FEEDS: 'lvie' }), /FEEDS must be "live" or "snapshot"/);
    assert.throws(() => mode({ FEEDS: '1', WORKERS_CI: '1' }), /FEEDS must be/);
  });

  test('a CI or hosting build is live without any flag', () => {
    // What Cloudflare Workers Builds sets, all together and one at a time.
    const workersBuilds = {
      CI: 'true',
      WORKERS_CI: '1',
      WORKERS_CI_BRANCH: 'main',
      WORKERS_CI_BUILD_UUID: '6b0f2a52-0f3b-4a7e-9d51-2f6c0a1e8c11',
      WORKERS_CI_COMMIT_SHA: 'b70a8a5',
    };
    assert.equal(mode(workersBuilds), 'live');
    for (const [name, value] of Object.entries(workersBuilds)) assert.equal(mode({ [name]: value }), 'live', name);
    assert.equal(mode({ CF_PAGES: '1' }), 'live');
    assert.equal(mode({ CF_PAGES_BRANCH: 'main' }), 'live');
    assert.equal(mode({ GITHUB_ACTIONS: 'true' }), 'live');
    assert.equal(mode({ CI: 'true', FEEDS: 'live' }), 'live');
  });

  test('FEEDS=snapshot in a CI build is an error that names what gave the build away', () => {
    assert.throws(() => mode({ WORKERS_CI: '1', FEEDS: 'snapshot' }), /not allowed in a CI or production build \(WORKERS_CI is set\)/);
    assert.throws(() => mode({ CI: 'true', FEEDS: 'snapshot' }), /\(CI is set\)/);
    assert.throws(() => mode({ CF_PAGES: '1', FEEDS: 'SNAPSHOT' }), /\(CF_PAGES is set\)/);
  });

  test('a CI variable that is switched off does not count', () => {
    assert.deepEqual(ciMarkers({ CI: 'false', WORKERS_CI: '0', CF_PAGES: '' }), []);
    assert.equal(mode({ CI: 'false' }), 'snapshot');
    assert.deepEqual(ciMarkers({ WORKERS_CI: '1', CI: 'true', CITY: 'Berkeley' }), ['CI', 'WORKERS_CI']);
  });
});

describe('snapshot', async () => {
  const manifest = JSON.parse(await readFile(snapshot('manifest.json'), 'utf8'));

  test('every file in the manifest is there, and fit to commit', async () => {
    assert.ok(Object.keys(manifest).length >= 3, 'two feeds and at least one graphic');
    for (const [url, name] of Object.entries(manifest)) {
      assert.match(url, /^https:\/\//);
      assert.match(name, /^[a-z0-9-]+\.(xml|html|webp)$/);
      const { size } = await stat(snapshot(name));
      if (name.endsWith('.webp')) {
        // AGENTS.md, "Image assets".
        assert.ok(size < 1024 * 1024, `${name} is ${size} bytes`);
      } else {
        assert.ok(!mentionsExcludedName(await readFile(snapshot(name), 'utf8')), `${name} mentions the excluded name`);
      }
    }
  });

  test('the readers get a sermon and the carousel graphics from it, without the network', async () => {
    const fetch = mock.method(globalThis, 'fetch', () => {
      throw new Error('the network was used');
    });
    // The mode is read from the environment when src/data/feed.ts loads. On a CI
    // runner, forcing the snapshot is an error unless the CI variables go first.
    for (const name of ciMarkers(process.env)) delete process.env[name];
    process.env.FEEDS = 'snapshot';
    const { fetchFeed } = await import('../src/data/feed.ts');
    const { getLatestSermon } = await import('../src/data/sermons.ts');
    const { getAnnouncements, getAnnouncementImageFiles } = await import('../src/data/announcements.ts');

    const sermon = await getLatestSermon();
    assert.equal(sermon?.title, 'Sunday Service');
    assert.match(sermon.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(sermon.embedUrl, /^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]{11}$/);

    const { recent, graphics } = await getAnnouncements();
    assert.ok(recent.length > 0 && recent.length <= 4);
    assert.match(recent[0].href, /^https:\/\/mailchi\.mp\//);
    assert.ok(graphics.length > 0);
    const files = await getAnnouncementImageFiles();
    for (const { alt, src, srcset, width, height } of graphics) {
      assert.ok(alt);
      assert.ok(width >= 400 && width <= 1536 && height >= 200, `${width}×${height}`);
      assert.ok(srcset.endsWith(`${src} ${width}w`));
      for (const [, name] of srcset.matchAll(/\/announcement-graphics\/(\S+) \d+w/g)) assert.ok(files.has(name), name);
    }

    await assert.rejects(fetchFeed('https://example.com/feed', 'test'), /not in the feed snapshot/);
    assert.equal(fetch.mock.callCount(), 0);
  });
});
