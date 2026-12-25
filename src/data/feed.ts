// Reads over the network at build time: the feeds (announcements.ts and
// sermons.ts) and the newest newsletter's graphics (announcement-images.ts).
//
// On a developer's machine the reads also go through a local cache (see
// feed-cache.ts): a graphic is downloaded once, and a feed that cannot be read
// is answered from the last copy that could. A CI or production build has no
// cache, and reads everything live.
//
// A feed or a graphic that cannot be read fails the build: fetchFeed and
// fetchFile throw, and sermons.ts and announcements.ts turn that into the
// error that stops it. Cloudflare then keeps the site it deployed last, which
// is better than a new one with its sermons or announcements missing.
import { setTimeout as sleep } from 'node:timers/promises';

import { CACHE_DIRECTORY, cacheDirectory, readCached, writeCached } from './feed-cache.ts';

/**
 * How long to wait before each further read of an address that failed.
 *
 * A build with a local cache, on a developer's machine, tries three times and
 * then uses the copy it saved if it has one (fetchFeed), so it is not kept
 * waiting.
 *
 * A build without one, in CI or production, has nothing to stand in, and a
 * read that fails there fails the build. So it tries six times, over about two
 * minutes. YouTube's feeds answer 503 in spells that last for hours, in which
 * many reads fail but not all: in December 2026, three tries within seven
 * seconds lost three builds of the live site in a row. A real outage still
 * fails the build, two minutes later.
 */
const RETRY_DELAYS_MS = { local: [2000, 5000], unattended: [2000, 5000, 15000, 30000, 60000] };
const FEED_TIMEOUT_MS = 10000;
// A graphic can be several megabytes, so it gets longer than a feed does.
const FILE_TIMEOUT_MS = 20000;
/** The largest file read into memory. The largest graphic seen so far is 4.3 MB. */
const MAX_FILE_BYTES = 20 * 1024 * 1024;

export interface ReadOptions {
  /** Waits out the pause before another try. The tests pass their own, so that they do not wait. */
  pause?: (ms: number) => Promise<unknown>;
}

/**
 * Reads one address. A failed read is tried again after each pause in
 * RETRY_DELAYS_MS, each try with its own time limit. Throws the last try's
 * error if every try fails. What that means is up to the caller: a feed or a
 * graphic that cannot be read fails the build.
 */
async function read<T>(
  url: string,
  label: string,
  timeoutMs: number,
  { pause = sleep }: ReadOptions,
  body: (res: Response) => Promise<T>,
): Promise<T> {
  const delays = cacheDirectory() ? RETRY_DELAYS_MS.local : RETRY_DELAYS_MS.unattended;
  for (let failed = 0; ; failed++) {
    try {
      // The signal also covers reading the body, so a stalled download counts as a failed try.
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await body(res);
    } catch (err) {
      const delay = delays[failed];
      if (delay === undefined) throw err;
      console.warn(`[${label}] Read of ${url} failed (${err}); trying again in ${delay / 1000} s.`);
      await pause(delay);
    }
  }
}

let announced = false;

/** The local cache's folder, or null in a build that has none. Says once that the cache is in use. */
function localCache() {
  const directory = cacheDirectory();
  if (directory && !announced) {
    announced = true;
    console.info(`[feeds] Using the local download cache in ${CACHE_DIRECTORY}/ (FEED_CACHE=off reads everything live).`);
  }
  return directory;
}

/** For example "less than a minute", "3 hours" or "12 days". */
function age(since: Date) {
  const minutes = Math.round((Date.now() - since.getTime()) / 60000);
  const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (minutes < 1) return 'less than a minute';
  if (minutes < 90) return count(minutes, 'minute');
  if (minutes < 36 * 60) return count(Math.round(minutes / 60), 'hour');
  return count(Math.round(minutes / (24 * 60)), 'day');
}

/**
 * The body as text: a feed, or a web page. Always read live. Locally, a read
 * that worked is saved, and a read that failed is answered from the last one
 * saved for that address, with a warning that says how old it is.
 *
 * Throws if every try failed and there is no saved copy, which a CI or
 * production build never has: there, a feed that is down fails the build.
 */
export async function fetchFeed(url: string, label: string, options: ReadOptions = {}): Promise<string> {
  const cache = localCache();
  let body: string;
  try {
    body = await read(url, label, FEED_TIMEOUT_MS, options, (res) => res.text());
  } catch (err) {
    const cached = cache && (await readCached(cache, url));
    if (!cached) throw err;
    console.warn(
      `[${label}] Read of ${url} failed (${err}); using the copy read ${age(cached.savedAt)} ago, from ${CACHE_DIRECTORY}/.`,
    );
    return cached.data.toString('utf8');
  }
  if (cache && body) await writeCached(cache, url, Buffer.from(body));
  return body;
}

/**
 * The body as bytes, for a file of at most 20 MiB. Locally, an image is
 * downloaded once and read from the cache after that: its address is taken to
 * always return the same file, as Mailchimp's do.
 */
export async function fetchFile(url: string, label: string, options: ReadOptions = {}): Promise<Buffer> {
  const cache = localCache();
  const cached = cache && (await readCached(cache, url));
  if (cached) return cached.data;

  const { data, type } = await read(url, label, FILE_TIMEOUT_MS, options, async (res) => {
    // Checked twice: the header lets an oversized file be refused before it is downloaded, but it can be absent or wrong.
    if (Number(res.headers.get('content-length')) > MAX_FILE_BYTES) throw new Error('file too large');
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > MAX_FILE_BYTES) throw new Error('file too large');
    return { data, type: res.headers.get('content-type') ?? '' };
  });
  // Only what the server calls an image is kept, so an error page sent with status 200 is not.
  if (cache && data.length > 0 && /^image\//i.test(type)) await writeCached(cache, url, data);
  return data;
}
