// The repository's conventions, as checks. A failure message here says what
// the convention is and how to meet it. No network and no build: `npm test` in the repository root. The checks that
// need the built pages are in scripts/check-dist.mjs (`npm run check`).
//
// This file is not part of the site's build.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

import { nav, origin, staff, sundayMoments, sundayScheduleChanges } from '../src/data/site.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = (file) => readFileSync(path.join(root, file), 'utf8');
/** Every file under a folder of the repository, as paths from its root. */
function files(folder) {
  const found = [];
  for (const name of readdirSync(path.join(root, folder))) {
    const file = path.join(folder, name);
    if (statSync(path.join(root, file)).isDirectory()) found.push(...files(file));
    else found.push(file);
  }
  return found;
}
const astroFiles = files('src').filter((file) => file.endsWith('.astro'));

describe('leadership lists', () => {
  // The pastors are in the church's own order, and so are the roles.
  const UNSORTED = ['Pastors'];
  const english = new Intl.Collator('en');
  const byDisplayedName = (a, b) => {
    const [firstA, ...restA] = a.split(' ');
    const [firstB, ...restB] = b.split(' ');
    return english.compare(firstA, firstB) || english.compare(restA.join(' '), restB.join(' '));
  };

  for (const { role, people } of staff.filter((group) => !UNSORTED.includes(group.role))) {
    test(`${role}: alphabetical by first name, then last name`, () => {
      assert.deepEqual(
        [...people],
        [...people].sort(byDisplayedName),
        `Put the ${role} in src/data/site.ts back in alphabetical order (first name, then last name).`,
      );
      assert.equal(new Set(people).size, people.length, `${role} lists someone twice.`);
    });
  }
});

describe('a change to the Sunday schedule', () => {
  // A page built before the change shows the old times as text for search engines until it is rebuilt.
  test('has a cron trigger in the rebuild Worker that rebuilds the site that morning', () => {
    const crons = /"crons":\s*\[([^\]]*)\]/.exec(source('workers/monthly-rebuild/wrangler.jsonc'))[1];
    for (const { from } of sundayScheduleChanges) {
      const [, month, day] = from.split('-').map(Number);
      assert.match(
        crons,
        new RegExp(`"\\d+ \\d+ ${day} ${month} \\*"`),
        `The schedule changes on ${from}. Add a cron trigger for that day ("0 9 ${day} ${month} *") to workers/monthly-rebuild/wrangler.jsonc, and redeploy the Worker.`,
      );
    }
  });
});

describe('the rebuild Worker’s schedule', () => {
  // The triggers are live only once the Worker is deployed by hand, and its README is where the times are in Berkeley's.
  test('is the same in wrangler.jsonc, in the table in its README and in its tests', () => {
    const crons = [.../"crons":\s*\[([^\]]*)\]/.exec(source('workers/monthly-rebuild/wrangler.jsonc'))[1].matchAll(/"([^"]+)"/g)].map(([, cron]) => cron);
    const table = [...source('workers/monthly-rebuild/README.md').matchAll(/^\| `([^`]+)` \|/gm)].map(([, cron]) => cron);
    assert.deepEqual(
      table,
      crons,
      'The table under "The schedule" in workers/monthly-rebuild/README.md does not list the cron triggers that "crons" in workers/monthly-rebuild/wrangler.jsonc has. Make the two agree, in the same order.',
    );
    const tests = source('workers/monthly-rebuild/test/rebuild.test.js');
    for (const cron of crons) {
      assert.ok(tests.includes(`"${cron}"`), `workers/monthly-rebuild/test/rebuild.test.js does not run the "${cron}" trigger. Add it to the triggers at the top of that file.`);
    }
  });
});

describe('typefaces', () => {
  // The church asked for sans-serif type only. Outfit and Figtree are the two it has seen and accepted.
  const ACCEPTED = ['figtree', 'outfit'];

  test('every font stack is sans-serif', () => {
    const css = source('src/styles/global.css').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, name, stack] of css.matchAll(/(--font-[\w-]+|font-family)\s*:\s*([^;]+);/g)) {
      if (/^var\(/.test(stack.trim()) || /mono/.test(name)) continue;
      assert.match(stack, /\bsans-serif\b\s*$|\bui-sans-serif\b/, `${name} does not fall back to sans-serif.`);
      assert.doesNotMatch(
        stack.replace(/\b(ui-)?sans-serif\b/g, ''),
        /\bserif\b|Georgia|Times|Fraunces|Garamond|Playfair|Merriweather|Lora\b/i,
        `${name} names a serif typeface. The site is set in sans-serif type only.`,
      );
    }
  });

  test('only the accepted families are installed', () => {
    const { dependencies } = JSON.parse(source('package.json'));
    const families = Object.keys(dependencies)
      .filter((name) => name.startsWith('@fontsource'))
      .map((name) => name.split('/')[1]);
    assert.deepEqual(
      families.sort(),
      ACCEPTED,
      'Confirm a change of typeface with the church before adding it here. It has to be sans-serif.',
    );
  });
});

describe('test data', () => {
  test('the test folders hold tests and nothing else', () => {
    const others = [...files('test'), ...files('workers/monthly-rebuild/test')].filter((file) => !/\.test\.(mjs|js)$/.test(file));
    assert.deepEqual(
      others,
      [],
      'A test writes the feed, email or image it needs in its own code. A downloaded feed, email or newsletter graphic is never committed, as a fixture or otherwise.',
    );
  });
});

describe('reading over the network', () => {
  test('only src/data/feed.ts calls fetch', () => {
    const callers = files('src')
      .filter((file) => /\.(astro|ts|mjs|js)$/.test(file) && file !== 'src/data/feed.ts')
      .filter((file) => /\bfetch\s*\(/.test(source(file)));
    assert.deepEqual(
      callers,
      [],
      'Read external data with fetchFeed or fetchFile from src/data/feed.ts: they retry, time out and use the local cache. No other file calls fetch.',
    );
  });
});

describe('links', () => {
  test('the main navigation links to Members between This Week and Give', () => {
    assert.deepEqual(nav.map((item) => item.label), ['About', 'Ministries', 'Sermons', 'This Week', 'Members', 'Give']);
    assert.equal(nav.find((item) => item.label === 'Members').href, '/members/');
  });

  test('the Members page links to the reimbursement form', () => {
    const members = source('src/pages/members.astro');
    assert.ok(members.includes('href={links.reimbursementForm}'), 'Link the reimbursement form from the Members page.');
  });

  test('no <a> has a target or rel written by hand', () => {
    const offenders = astroFiles
      .filter((file) => file !== 'src/components/ExternalLink.astro')
      .filter((file) => /<a\s[^>]*?\b(?:target|rel)\s*=/.test(source(file)));
    assert.deepEqual(
      offenders,
      [],
      'A link to another website is written with src/components/ExternalLink.astro, which adds target, rel and "(opens in new tab)". A link within the site is a plain <a> with neither.',
    );
  });
});

describe('copy kept in src/data/site.ts', () => {
  // Whole sentences only: a clip's two-word caption can honestly turn up in a page's own prose.
  const kept = [origin.lead, origin.presbytery, ...sundayMoments.map((moment) => moment.text)].filter(
    (sentence) => sentence.length >= 40,
  );

  test('pages and components take it from there, and do not retype it', () => {
    for (const file of astroFiles) {
      const code = source(file);
      for (const sentence of kept) {
        assert.ok(
          !code.includes(sentence),
          `${file} retypes "${sentence}". Import it from src/data/site.ts, so that it is written once.`,
        );
      }
    }
  });
});

describe('ambient clips in public/media/', () => {
  const WIDTH = 1280;
  const HEIGHT = 720;
  const MAX_BYTES = 2 * 1024 * 1024;
  const media = files('public/media');
  const names = media.filter((file) => file.endsWith('.webm')).map((file) => path.basename(file, '.webm'));
  const remedy = 'Encode it with scripts/encode-clip.sh.';

  /** The width and height of an MP4's video track, from its tkhd box, and whether it has a sound track. */
  function mp4(file) {
    const bytes = readFileSync(path.join(root, file));
    let width = 0;
    let height = 0;
    for (let at = bytes.indexOf('tkhd'); at !== -1; at = bytes.indexOf('tkhd', at + 4)) {
      const version = bytes[at + 4];
      // After the type: version and flags, the times and ids (20 bytes, or 32 in version 1), then 60 bytes up to the width and height, each a 16.16 number.
      const size = at + 4 + (version === 1 ? 36 : 24) + 52;
      const trackWidth = bytes.readUInt32BE(size) / 65536;
      const trackHeight = bytes.readUInt32BE(size + 4) / 65536;
      if (trackWidth > 0) [width, height] = [trackWidth, trackHeight];
    }
    return { width, height, sound: bytes.includes('soun') || bytes.includes('mp4a') };
  }

  test('every file is a clip’s MP4, WebM, phone-sized MP4 or poster', () => {
    const expected = names.flatMap((name) => [`${name}.mp4`, `${name}.webm`, `${name}-480.mp4`, `${name}-poster.webp`]).sort();
    assert.deepEqual(
      media.map((file) => path.basename(file)).sort(),
      expected,
      `Each clip is four files: name.mp4, name.webm, name-480.mp4 and name-poster.webp. ${remedy}`,
    );
  });

  for (const name of names) {
    test(`${name}: ${WIDTH}×${HEIGHT}, silent, and small`, async () => {
      const video = mp4(`public/media/${name}.mp4`);
      assert.deepEqual([video.width, video.height], [WIDTH, HEIGHT], `${name}.mp4 is not ${WIDTH}×${HEIGHT}. ${remedy}`);
      assert.equal(video.sound, false, `${name}.mp4 has an audio track. ${remedy}`);

      const webm = readFileSync(path.join(root, `public/media/${name}.webm`));
      assert.ok(webm.includes('V_VP9'), `${name}.webm is not VP9. ${remedy}`);
      assert.ok(!/A_(OPUS|VORBIS|AAC)/.test(webm.toString('latin1', 0, 4096)), `${name}.webm has an audio track. ${remedy}`);

      // The poster is the clip's first frame. It may be smaller than the clip, never another shape.
      const poster = await sharp(path.join(root, `public/media/${name}-poster.webp`)).metadata();
      assert.equal(poster.width * HEIGHT, poster.height * WIDTH, `${name}-poster.webp is not 16:9 like its clip. ${remedy}`);
      assert.ok(poster.width <= WIDTH, `${name}-poster.webp is wider than its clip. ${remedy}`);

      for (const extension of ['mp4', 'webm']) {
        const { size } = statSync(path.join(root, `public/media/${name}.${extension}`));
        assert.ok(size <= MAX_BYTES, `${name}.${extension} is ${size} bytes; a 720p ambient clip is under ${MAX_BYTES}. ${remedy}`);
      }

      // The clip a phone plays: smaller in both senses, or there is no reason to have it.
      const phone = mp4(`public/media/${name}-480.mp4`);
      // Shown 16:9 like the clip: 854 px are stored, and the file says to show them 853⅓ wide.
      assert.ok(phone.height === 480 && Math.abs(phone.width - (480 * 16) / 9) < 1, `${name}-480.mp4 is not 16:9 at 480 px tall. ${remedy}`);
      assert.equal(phone.sound, false, `${name}-480.mp4 has an audio track. ${remedy}`);
      const small = statSync(path.join(root, `public/media/${name}-480.mp4`)).size;
      const smallest = Math.min(...['mp4', 'webm'].map((extension) => statSync(path.join(root, `public/media/${name}.${extension}`)).size));
      assert.ok(small < smallest, `${name}-480.mp4 is ${small} bytes, no smaller than the 720p clip (${smallest}). ${remedy}`);
    });
  }
});

describe('committed images', () => {
  const MAX_WIDTH = 2800;
  const MAX_BYTES = 1024 * 1024;
  // Bigger on purpose: `file: 'why'`.
  const EXCEPTIONS = {};
  const images = [...files('src/assets'), ...files('public')].filter((file) => /\.(webp|png|jpe?g|avif|gif)$/i.test(file));

  test('Apple devices can request the home-screen icon at the site root', () => {
    const icon = '/images/apple-touch-icon.png';
    assert.ok(images.includes(path.join('public', icon)), 'Regenerate the Apple touch icon with scripts/build-share-assets.mjs.');
    const rules = source('public/_redirects').split('\n').map((line) => line.trim().replace(/\s+/g, ' '));
    for (const name of ['/apple-touch-icon.png', '/apple-touch-icon-:variant.png']) {
      assert.ok(rules.includes(`${name} ${icon} 200`), `Serve ${name} from ${icon} with a 200 rule in public/_redirects.`);
    }
  });

  test('only web-ready files are in src/ and public/', () => {
    const originals = [...files('src'), ...files('public')].filter((file) =>
      /\.(heic|heif|tiff?|raw|cr[23]|nef|arw|dng|orf|rw2|psd|bmp|mov|avi|mkv)$/i.test(file),
    );
    assert.deepEqual(originals, [], 'Camera originals and source files stay outside the repository. Commit the web-ready WebP, PNG, SVG, MP4 or WebM made from them.');
  });

  test('file names are lowercase words joined by hyphens', () => {
    const misnamed = [...files('src/assets'), ...files('public/images'), ...files('public/media')].filter(
      (file) => !/^[a-z0-9]+(-[a-z0-9]+)*\.[a-z0-9]+$/.test(path.basename(file)),
    );
    assert.deepEqual(misnamed, [], 'Name an asset for what it shows, in lowercase with hyphens: congregation-easter.webp.');
  });

  for (const file of images) {
    test(`${file} is at most ${MAX_WIDTH} px wide and under 1 MiB`, async () => {
      if (file in EXCEPTIONS) return;
      const { width } = await sharp(path.join(root, file)).metadata();
      const { size } = statSync(path.join(root, file));
      const remedy = `Make a photograph's file with scripts/prepare-photo.mjs, or give the reason in EXCEPTIONS in ${path.basename(import.meta.url)}.`;
      assert.ok(width <= MAX_WIDTH, `${file} is ${width} px wide. ${remedy}`);
      assert.ok(size < MAX_BYTES, `${file} is ${size} bytes. ${remedy}`);
    });
  }

  test('a photograph in src/assets/ is WebP', () => {
    const photographs = files('src/assets').filter((file) => /\.jpe?g$/i.test(file));
    assert.deepEqual(photographs, [], 'Astro resizes what is in src/assets/ for each screen; commit a photograph there as WebP.');
  });
});
