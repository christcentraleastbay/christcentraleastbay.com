/**
 * Build guard: fails if the built site mentions the name that must never
 * appear on it. `npm run build` runs this after `astro build`; to run it on
 * its own, from the repo root:
 *
 *   node scripts/check-dist.mjs
 *
 * The name and how text is normalized before matching (case, spacing,
 * hyphens, invisible characters) come from src/data/excluded-name.mjs, the
 * same check the feed readers use, so the two cannot drift apart.
 *
 * Every text file under dist/ is read twice: as written, and again with tags
 * removed (in HTML, XML and SVG) and entities and escapes decoded, which
 * catches a name split across tags or spelled with "&#...;", "\u...." or
 * "%.." codes. File paths are checked too. Images, video and fonts are not
 * text and are only checked by path. No dependencies.
 */
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findExcludedName, normalize } from '../src/data/excluded-name.mjs';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));

// '' covers the extensionless files Cloudflare reads, _headers and _redirects.
const TEXT_EXTENSIONS = new Set([
  '.html', '.json', '.xml', '.txt', '.js', '.mjs', '.css', '.svg', '.webmanifest', '.map', '',
]);
const MARKUP_EXTENSIONS = new Set(['.html', '.xml', '.svg']);

/** Characters of normalized text shown on each side of a match. */
const CONTEXT = 40;

// Entities that stand for a character with no width decode to nothing, so
// they cannot split the name. Any other named entity is left as it is, which
// normalizes to a gap between words.
const ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
  ['shy', ''],
  ['zwj', ''],
  ['zwnj', ''],
  ['zerowidthspace', ''],
  ['nobreak', ''],
]);

const fromCodePoint = (match, point) => (point <= 0x10ffff ? String.fromCodePoint(point) : match);

/**
 * The text with HTML entities, JavaScript/JSON escapes and URL escapes
 * decoded. Tags are removed first in markup files only: in scripts and
 * styles "<" and ">" are operators, not tags.
 */
function decode(text, markup) {
  return (markup ? text.replace(/<[^>]*>/g, '') : text)
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
      if (code[0] !== '#') return ENTITIES.get(code.toLowerCase()) ?? match;
      return fromCodePoint(match, /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
    })
    .replace(/\\u\{([0-9a-f]+)\}|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi, (match, braced, four, two) =>
      fromCodePoint(match, parseInt(braced ?? four ?? two, 16)),
    )
    .replace(/(?:%[0-9a-f]{2})+/gi, (match) => {
      try {
        return decodeURIComponent(match);
      } catch {
        return match;
      }
    });
}

/** A short excerpt around the name in `text`, or null if the name is not in it. */
function excerpt(text) {
  const normalized = normalize(text);
  const at = findExcludedName(normalized);
  if (at === -1) return null;
  return normalized.slice(Math.max(0, at - CONTEXT), at + CONTEXT).trim();
}

let entries;
try {
  entries = await readdir(dist, { recursive: true, withFileTypes: true });
} catch (err) {
  console.error(`check-dist: cannot read ${dist} (${err.message}). Run "astro build" first.`);
  process.exit(1);
}

const problems = [];
let scanned = 0;
for (const entry of entries) {
  if (!entry.isFile()) continue;
  const path = join(entry.parentPath, entry.name);
  const name = relative(dist, path);

  const inPath = excerpt(name);
  if (inPath) problems.push({ name, where: 'file path', found: inPath });

  const extension = extname(entry.name).toLowerCase();
  if (!TEXT_EXTENSIONS.has(extension)) continue;
  scanned++;
  const text = await readFile(path, 'utf8');
  const asWritten = excerpt(text);
  if (asWritten) {
    problems.push({ name, where: 'text', found: asWritten });
    continue;
  }
  const decoded = excerpt(decode(text, MARKUP_EXTENSIONS.has(extension)));
  if (decoded) problems.push({ name, where: 'text with tags removed and escapes decoded', found: decoded });
}

if (problems.length > 0) {
  console.error(`check-dist: the excluded name is in the built site (${problems.length} place(s)):`);
  for (const { name, where, found } of problems) {
    console.error(`  dist/${name} (${where}): …${found}…`);
  }
  console.error('Remove it at the source, then build again. Do not deploy this build.');
  process.exit(1);
}

console.log(`check-dist: ${scanned} text files in dist/ scanned; the excluded name is not in them.`);
