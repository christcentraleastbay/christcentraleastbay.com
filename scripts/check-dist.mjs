/**
 * Checks the built pages in dist/ against the site's conventions for links,
 * button labels and images. Run after a build, from the repository root:
 *
 *   npm run build && npm run check
 *
 * CI runs it after every build. It reads the HTML that was built and nothing
 * else, so it sees a link whatever component or data it was written from.
 * `checkPage` is exported for test/check-dist.test.mjs.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { decodeEntities } from '../src/data/xml.ts';

/** Addresses on these hosts are the site itself. Every other http(s) address is another website. */
const OWN_HOSTS = ['www.christcentraleastbay.com', 'christcentraleastbay.com'];

/**
 * Names, which keep their capitals inside a button's label. Everything else
 * in a label is sentence case: "Plan your visit", not "Plan Your Visit".
 * Add a name here when a new button needs one.
 */
const NAMES = [
  'Christ Central East Bay',
  'Christ Central SF',
  'Christ Central',
  'Church Center',
  'Westminster Standards',
  'This Week',
  'Google Maps',
  'Google',
  'YouTube',
  'Spotify',
  'Instagram',
  'Mailchimp',
  'BART',
  'AC Transit',
  'God',
  'Jesus',
  'Bible',
  ...['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  ...['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
];

const attribute = (attributes, name) => {
  const found = new RegExp(`(?:^|\\s)${name}(?:=(?:"([^"]*)"|'([^']*)'|([^\\s>]+)))?(?=\\s|$)`, 'i').exec(attributes);
  return found ? decodeEntities(found[1] ?? found[2] ?? found[3] ?? '') : undefined;
};
/** What a screen reader would read out for the markup inside an element: its text, and the alt text of its images. */
const spoken = (html) =>
  decodeEntities(
    html
      .replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<img\b([^>]*)>/gi, (_, attributes) => ` ${attribute(attributes, 'alt') ?? ''} `)
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
const classes = (attributes) => (attribute(attributes, 'class') ?? '').split(/\s+/);
/** Styled as a button: the .btn and .pill classes of global.css, or anything else fully rounded. */
const isButton = (attributes) => classes(attributes).some((name) => /^btn(-|$)/.test(name) || name === 'pill' || name === 'rounded-full');

/** Null if a button's label is in sentence case, or the word that is not. */
function capitalizedWord(label) {
  let rest = label.replace(/\(opens in new tab\)/i, ' ');
  for (const name of NAMES) rest = rest.replaceAll(new RegExp(`\\b${name}\\b`, 'g'), ' ');
  const [, ...later] = rest.trim().split(/\s+/);
  return later.find((word) => /^[A-Z]/.test(word)) ?? null;
}

/** Everything wrong with one built page, as sentences. */
export function checkPage(html) {
  const problems = [];

  for (const [, attributes, inside] of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = attribute(attributes, 'href');
    if (href === undefined) continue;
    const name = attribute(attributes, 'aria-label') ?? spoken(inside);
    const target = attribute(attributes, 'target');
    const rel = (attribute(attributes, 'rel') ?? '').split(/\s+/);
    const link = `The link to ${href} ("${name}")`;
    const external = /^https?:\/\//i.test(href) && !OWN_HOSTS.includes(new URL(href).hostname);

    if (external) {
      if (target !== '_blank' || !rel.includes('noopener') || !rel.includes('noreferrer')) {
        problems.push(`${link} goes to another website, so it opens in a new tab: write it with src/components/ExternalLink.astro.`);
      } else if (!/new tab/i.test(name)) {
        problems.push(
          `${link} opens a new tab and its name does not say so. ExternalLink adds "(opens in new tab)" to a link's text; an aria-label replaces that text, so the label has to say it itself.`,
        );
      } else if (/new tab.*new tab/i.test(name)) {
        problems.push(`${link} says twice that it opens a new tab: pass notice={false} to ExternalLink where the link's own text says it.`);
      }
    } else if (target !== undefined) {
      problems.push(`${link} is within the site (a page, a redirect such as /give, a file or a mailto:), so it stays in the same tab: write a plain <a> with no target.`);
    }

    if (isButton(attributes) && name) {
      const word = capitalizedWord(name);
      if (word) {
        problems.push(`The button "${name}" is not in sentence case ("${word}"). If that is a name, add it to NAMES in scripts/check-dist.mjs.`);
      }
    }
  }

  for (const [, attributes, inside] of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
    const name = spoken(inside);
    const word = name && capitalizedWord(name);
    if (word) problems.push(`The button "${name}" is not in sentence case ("${word}"). If that is a name, add it to NAMES in scripts/check-dist.mjs.`);
    if (!name && !attribute(attributes, 'aria-label')) problems.push('A <button> has neither text nor an aria-label.');
  }

  for (const [, attributes] of html.matchAll(/<img\b([^>]*)>/gi)) {
    const image = `The image ${attribute(attributes, 'src') ?? ''}`;
    if (attribute(attributes, 'alt') === undefined) problems.push(`${image} has no alt attribute. Describe it, or write alt="" if it is decoration.`);
    if (attribute(attributes, 'width') === undefined || attribute(attributes, 'height') === undefined) {
      problems.push(`${image} has no width and height, so the page jumps when it loads.`);
    }
  }

  return problems;
}

/**
 * The home page is what the rebuild Worker reads to decide whether the newest
 * sermon and the newest church email are on the site (workers/monthly-rebuild/).
 */
export function checkHomePage(html) {
  const problems = [];
  if (!/youtube\.com\/watch\?v=[\w-]{11}(?![\w-])/.test(html)) {
    problems.push('The home page has no link to the latest sermon on YouTube. The rebuild Worker looks for its video ID there.');
  }
  if (!/<a\b[^>]*\shref="https:\/\/mailchi\.mp\/[^"]+"/.test(html)) {
    problems.push('The home page has no link to the newest church email (an href to mailchi.mp). The rebuild Worker looks for it there.');
  }
  return problems;
}

function pages(folder) {
  return readdirSync(folder).flatMap((name) => {
    const file = path.join(folder, name);
    if (statSync(file).isDirectory()) return pages(file);
    return file.endsWith('.html') ? [file] : [];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  let built;
  try {
    built = pages(dist);
  } catch {
    built = [];
  }
  if (built.length === 0) {
    console.error('There are no built pages in dist/. Run `npm run build` first.');
    process.exit(1);
  }

  let failed = 0;
  for (const file of built) {
    const html = readFileSync(file, 'utf8');
    const problems = checkPage(html);
    if (path.relative(dist, file) === 'index.html') problems.push(...checkHomePage(html));
    for (const problem of new Set(problems)) console.error(`${path.relative(dist, file)}: ${problem}`);
    failed += problems.length;
  }
  if (failed) {
    console.error(`\n${failed} problem${failed === 1 ? '' : 's'} in the built pages.`);
    process.exit(1);
  }
  console.log(`Checked ${built.length} built pages: links, button labels and images are as the site's conventions have them.`);
}
