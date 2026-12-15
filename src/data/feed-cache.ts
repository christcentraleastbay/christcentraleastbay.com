// A cache on the developer's own machine for what feed.ts reads over the
// network. With it, a local build or dev server start does not download the
// same newsletter graphics again, and can still show the last feed it read
// when YouTube or Mailchimp is not answering.
//
// It is for local work only: a CI or production build never reads or writes
// it (see cacheDirectory), so the deployed site is always built from what the
// services say at that moment.
//
// The folder is inside node_modules/, which Git ignores, and holds two files
// for each address, named by a hash of the address: the body exactly as it was
// downloaded (.body), and a note with the address, the time and the body's
// checksum (.json). Nothing needs refreshing: a new newsletter has new graphic
// addresses, and a file not written for 30 days is deleted. Deleting the
// folder is always safe.
//
// This file imports only from Node and uses only types that Node can strip, so
// the tests can import it as it is.
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Relative to the repository root, which Astro and the npm scripts run from. */
export const CACHE_DIRECTORY = 'node_modules/.cache/cceb-feeds';

// Cloudflare Workers Builds, which builds the production site, sets CI=true
// and WORKERS_CI=1. GitHub Actions sets CI=true and GITHUB_ACTIONS=true.
const CI_VARIABLES = ['CI', 'WORKERS_CI', 'GITHUB_ACTIONS'];
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export interface Cached {
  data: Buffer;
  savedAt: Date;
}

/**
 * The cache folder, or null if this build must not use one: any CI variable
 * that is set to anything at all turns the cache off, and so does
 * FEED_CACHE=off (or 0, or false).
 */
export function cacheDirectory(env: Record<string, string | undefined> = process.env): string | null {
  if (CI_VARIABLES.some((name) => env[name])) return null;
  if (/^(off|0|false)$/i.test(env.FEED_CACHE?.trim() ?? '')) return null;
  return path.resolve(CACHE_DIRECTORY);
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

function filesFor(directory: string, url: string) {
  const base = path.join(directory, sha256(url).slice(0, 32));
  return { body: `${base}.body`, note: `${base}.json` };
}

/**
 * What was saved for an address, or null. A copy that is missing, empty, cut
 * short or changed since it was saved does not match its note's checksum and
 * counts as missing, so the caller downloads it again and replaces it.
 */
export async function readCached(directory: string, url: string): Promise<Cached | null> {
  try {
    const { body, note } = filesFor(directory, url);
    const saved = JSON.parse(await readFile(note, 'utf8'));
    const data = await readFile(body);
    const savedAt = new Date(saved.savedAt);
    if (saved.url !== url || data.length === 0 || sha256(data) !== saved.sha256) return null;
    if (Number.isNaN(savedAt.getTime())) return null;
    return { data, savedAt };
  } catch {
    return null;
  }
}

/** Written under another name and then renamed, so that a reader never finds half a file. */
async function writeAtomically(file: string, data: string | Buffer) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, data);
    await rename(temporary, file);
  } catch (err) {
    await rm(temporary, { force: true });
    throw err;
  }
}

/** Deletes what has not been written for 30 days: the graphics of newsletters long gone. */
async function prune(directory: string) {
  const cutoff = Date.now() - MAX_AGE_MS;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(directory, entry.name);
    // Another build may be deleting the same file.
    const old = await stat(file).then((s) => s.mtimeMs < cutoff, () => false);
    if (old) await rm(file, { force: true });
  }
}

/** Saves the body of an address. Never throws: a cache that cannot be written is only a slower next build. */
export async function writeCached(directory: string, url: string, data: Buffer): Promise<void> {
  try {
    await mkdir(directory, { recursive: true });
    const { body, note } = filesFor(directory, url);
    await writeAtomically(body, data);
    const saved = { url, savedAt: new Date().toISOString(), bytes: data.length, sha256: sha256(data) };
    await writeAtomically(note, `${JSON.stringify(saved, null, 2)}\n`);
    await prune(directory);
  } catch (err) {
    console.warn(`[feed-cache] Could not save ${url} in ${CACHE_DIRECTORY}/ (${err}).`);
  }
}
