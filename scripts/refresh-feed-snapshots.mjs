/**
 * Rewrites src/data/snapshots/, the copy of the live feed data that local
 * development is built from (see src/data/feed-mode.ts):
 *
 *   npm run snapshot:refresh
 *
 * Nothing here knows which addresses the site reads. The script runs the
 * site's own readers (src/data/sermons.ts and announcements.ts) against the
 * live sources with `fetch` replaced by a recorder, and keeps what they asked
 * for. So the snapshot holds exactly what a build reads, and a reader that
 * starts asking for something new is noticed here.
 *
 * What is kept is made smaller, and free of anything that changes from one
 * run to the next, so that a run with nothing new upstream changes no file:
 *
 *   - The YouTube feed loses each video's view and rating counts and its
 *     "updated" time.
 *   - The Mailchimp feed loses its "built at" time and every email's HTML but
 *     the newest one's, which is the only one the site reads. That takes the
 *     feed from about 1 MB to about 50 KB.
 *   - Only the graphics the carousel shows are kept, as WebP no wider than
 *     the widest file the carousel makes (the uploads are 0.4 to 2.3 MB each;
 *     see AGENTS.md, "Image assets").
 *   - Videos and emails that mention the excluded name are dropped, as the
 *     readers drop them, because the name must not be in the repository.
 *
 * Before anything is written, the readers are run again on the smaller copy
 * and must give the same sermon, emails and graphics as they gave live. Then
 * the new folder is written beside the old one and the two are swapped. If a
 * read fails (each is tried several times; YouTube's feed answers 503 now and
 * then), or a check does, the script exits with an error and the snapshot in
 * the repository is left as it was.
 */
import './resolve-ts.mjs';
import assert from 'node:assert/strict';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { mentionsExcludedName } from '../src/data/excluded-name.mjs';

const ATTEMPTS = 6;
/** The wait before the second attempt. It doubles each time: 2, 4, 8, 16 and 32 seconds. */
const BACKOFF_MS = 2000;
const TIMEOUT_MS = 30000;
/** The quality of the kept graphics. The carousel re-encodes them at 82, so this leaves room above it. */
const QUALITY = 90;
/** AGENTS.md's limit for one committed image. */
const MAX_IMAGE_BYTES = 1024 * 1024;

const directory = (path) => fileURLToPath(new URL(path, import.meta.url));
const target = directory('../src/data/snapshots');
const incoming = `${target}.new`;
const outgoing = `${target}.old`;

/** What `fetch` answers with, by address. Live: what was downloaded. Replay: the snapshot about to be written. */
let responses = new Map();
let replaying = false;
const liveFetch = globalThis.fetch;

async function download(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await liveFetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (attempt >= ATTEMPTS) throw new Error(`${url} could not be read in ${ATTEMPTS} attempts (${err})`);
      const wait = BACKOFF_MS * 2 ** (attempt - 1);
      console.warn(`Read of ${url} failed (${err}); trying again in ${wait / 1000} s.`);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

// The readers' own time limit and second attempt (src/data/feed.ts) are left out of it:
// each address is downloaded once, with the attempts above, and a failure is final.
globalThis.fetch = async (url) => {
  if (!responses.has(url)) {
    if (replaying) throw new Error(`${url} is not in the new snapshot`);
    responses.set(url, download(url));
  }
  return new Response(await responses.get(url));
};

/** What the home page gets from the readers, without the names of the image files, which follow their bytes. */
async function read(pass) {
  // The readers answer from the snapshot unless told otherwise, and announcements.ts
  // reads once per copy of the module, so each pass loads its own copy.
  process.env.FEEDS = 'live';
  const { getLatestSermon } = await import('../src/data/sermons.ts');
  const { getAnnouncements } = await import(`../src/data/announcements.ts?${pass}`);
  // One after the other, so that the addresses are always asked for in the same order.
  const sermon = await getLatestSermon();
  const { recent, graphics } = await getAnnouncements();
  return {
    sermon,
    recent,
    graphics: graphics.map(({ alt, href, width, height, srcset }) => ({
      alt,
      href,
      width,
      height,
      widths: srcset.match(/\d+w/g),
    })),
  };
}

function tidyYouTubeFeed(xml) {
  return xml
    .replace(/<entry>[\s\S]*?<\/entry>\s*/g, (entry) => (mentionsExcludedName(entry) ? '' : entry))
    .replace(/\s*<media:community>[\s\S]*?<\/media:community>/g, '')
    .replace(/\s*<updated>[^<]*<\/updated>/g, '');
}

function tidyMailchimpFeed(xml, text, newestHref) {
  const start = xml.indexOf('<item>');
  if (start === -1) return xml;
  /** The item's link as the readers write it; '' if it is not an address. */
  const href = (item) => (URL.canParse(text(item, 'link')) ? new URL(text(item, 'link')).href : '');
  const channel = xml.slice(0, start).replace(/\s*<(pubDate|lastBuildDate)>[^<]*<\/\1>/g, '');
  const items = xml.slice(start).replace(/<item>[\s\S]*?<\/item>\s*/g, (item) => {
    const bare = item.replace(/\s*<(description|content:encoded)>[\s\S]*?<\/\1>/g, '');
    if (href(bare) !== newestHref) return mentionsExcludedName(bare) ? '' : bare;
    // The feed has the email twice. The readers take <content:encoded> unless it is empty, so the other copy can go.
    const filled = item.match(/<content:encoded>([\s\S]*?)<\/content:encoded>/)?.[1].trim();
    return filled ? item.replace(/\s*<description>[\s\S]*?<\/description>/, '') : item;
  });
  return channel + items;
}

/** The graphic as the carousel's pipeline would first resize it, or null if the pipeline turns it away. */
async function webReady(url, data, prepareImage) {
  let width;
  try {
    ({ width } = await prepareImage(url, 'snapshot'));
  } catch {
    return null;
  }
  // The same steps as src/data/announcement-images.ts: stood upright, never enlarged, metadata dropped.
  return sharp(data)
    .rotate()
    .resize({ width, withoutEnlargement: true })
    .webp({ quality: QUALITY, smartSubsample: true, effort: 6 })
    .toBuffer();
}

async function main() {
  const live = await read('live');
  // A reader that could not read falls back and says nothing, so the failures are collected from the downloads themselves.
  const downloads = await Promise.allSettled(responses.values());
  const failures = downloads.filter((result) => result.status === 'rejected').map((result) => result.reason.message);
  assert.ok(failures.length === 0, failures.join('\n'));
  assert.ok(live.sermon, 'the YouTube feed has no "Sunday Service" recording the site can use');
  assert.ok(live.recent.length > 0, 'the Mailchimp feed has no email the site can use');
  assert.ok(live.graphics.length > 0, 'the newest email has no announcement graphics the carousel can use');

  const { prepareImage } = await import('../src/data/announcement-images.ts');
  const { text } = await import('../src/data/xml.ts');
  /** File name and contents. */
  const files = new Map();
  /** Address and file name: the snapshot's manifest.json. */
  const manifest = {};
  const add = (url, name, data) => {
    assert.ok(!files.has(name), `two addresses would both be kept as ${name}`);
    files.set(name, Buffer.from(data));
    manifest[url] = name;
  };
  let graphics = 0;
  for (const [url, download] of responses) {
    const data = await download;
    const { hostname } = new URL(url);
    const from = (domain) => hostname === domain || hostname.endsWith(`.${domain}`);
    if (from('youtube.com')) {
      add(url, 'youtube-feed.xml', tidyYouTubeFeed(data.toString('utf8')));
    } else if (from('campaign-archive.com')) {
      add(url, 'mailchimp-feed.xml', tidyMailchimpFeed(data.toString('utf8'), text, live.recent[0].href));
    } else if (from('mailchi.mp')) {
      // The newest email's web page, which the site reads only if the feed comes without the email.
      add(url, 'newsletter.html', data);
    } else if (from('mcusercontent.com')) {
      const webp = await webReady(url, data, prepareImage);
      if (!webp) continue;
      assert.ok(webp.length <= MAX_IMAGE_BYTES, `${url} is ${webp.length} bytes as WebP, over the limit for a committed image`);
      add(url, `announcement-graphic-${++graphics}.webp`, webp);
    } else {
      assert.fail(`the site read ${url}, which this script does not know how to keep`);
    }
  }
  for (const [name, data] of files) {
    if (name.endsWith('.webp')) continue;
    assert.ok(
      !mentionsExcludedName(data.toString('utf8')),
      `${name} mentions the excluded name (src/data/excluded-name.mjs), so it cannot be committed. ` +
        'If it is in the newest email, the snapshot has to wait for the next one.',
    );
  }

  responses = new Map(Object.entries(manifest).map(([url, name]) => [url, Promise.resolve(files.get(name))]));
  replaying = true;
  const replayed = await read('replay');
  try {
    assert.deepEqual(replayed, live);
  } catch (err) {
    throw new Error(`the new snapshot does not give what the live feeds gave.\n${err.message}`);
  }

  await rm(incoming, { recursive: true, force: true });
  await rm(outgoing, { recursive: true, force: true });
  await mkdir(incoming);
  for (const [name, data] of files) await writeFile(`${incoming}/${name}`, data);
  await writeFile(`${incoming}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
  // A folder cannot be renamed over one that has files in it, so the old one steps aside first.
  await rename(target, outgoing).catch((err) => {
    if (err.code !== 'ENOENT') throw err;
  });
  try {
    await rename(incoming, target);
  } catch (err) {
    await rename(outgoing, target).catch(() => {});
    throw err;
  }
  await rm(outgoing, { recursive: true, force: true });

  let total = 0;
  for (const [name, data] of files) {
    total += data.length;
    console.log(`${String(data.length).padStart(9)}  ${name}`);
  }
  console.log(`${String(total).padStart(9)}  bytes in ${files.size} files, plus manifest.json, in src/data/snapshots/`);
  console.log(`Latest sermon: ${live.sermon.dateLabel}. Newest email: ${live.recent[0].dateLabel}, ${graphics} graphics.`);
}

try {
  await main();
} catch (err) {
  console.error(`\nSnapshot not refreshed: ${err.message}\nsrc/data/snapshots/ is unchanged.`);
  process.exitCode = 1;
}
