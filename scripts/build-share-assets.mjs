/**
 * Rebuilds the generated brand assets from what is already in the repo:
 *
 *   public/images/og-*.jpg      1200×630 social share cards (og:image / twitter:image),
 *                               one for each entry of `shareCards` in src/data/site.ts
 *   public/favicon.ico          16/32/48 px icon for clients that fetch /favicon.ico
 *   public/images/app-icon-*.png and apple-touch-icon.png
 *                               the mark on cream, for a phone's home screen
 *                               (public/manifest.webmanifest, BaseLayout.astro)
 *
 * Run from the repo root after `npm ci`:
 *
 *   node scripts/build-share-assets.mjs
 *
 * A share card is a small web page in the site's own look, photographed by
 * headless Chrome, so it needs Chrome or Chromium on the machine
 * (CHROME_PATH=/path/to/chrome if it is not found). Nothing else is installed
 * for it: the colours are read from the @theme block of src/styles/global.css,
 * the typefaces are the font files the site serves (@fontsource-variable), the
 * name and each card's words come from src/data/site.ts, and the pictures are
 * the logo mark and the congregation photo. Fonts installed on the machine are not
 * used. Sharp (which ships with Astro) resizes the photo, encodes the JPEG and
 * makes the favicon.
 *
 * The card is a JPEG because several scrapers do not accept WebP, and a PNG
 * with a photograph in it does not fit the 300 KB budget. Look at the result
 * at full size and at a quarter of it, which is about the smallest a chat app
 * shows it. If what the cards show beside their words changes, so does
 * `shareImageAlt` in src/layouts/BaseLayout.astro. /images/ is cached for 30 days
 * (public/_headers) and share scrapers keep their own copies, so a new card
 * takes a while to be seen everywhere.
 */
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import sharp from 'sharp';

import { shareCards, site } from '../src/data/site.ts';

const run = promisify(execFile);
const root = new URL('../', import.meta.url);
const file = (relative) => fileURLToPath(new URL(relative, root));

const photoPath = file('src/assets/congregation.webp');
const markPath = file('src/assets/cceb-logo-mark.svg');
const themePath = file('src/styles/global.css');
const icoPath = file('public/favicon.ico');
/** The Latin subsets of the site's two typefaces, as BaseLayout.astro preloads them. */
const FONTS = [
  { family: 'Outfit Variable', weights: '100 900', woff2: file('node_modules/@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2') },
  { family: 'Figtree Variable', weights: '300 900', woff2: file('node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2') },
];

// ── Share card ──────────────────────────────────────────────────────────────

const CARD = { width: 1200, height: 630 };
const MAX_SHARE_BYTES = 300 * 1000;
/** Chrome draws the card at twice its size and Sharp scales that down, which keeps the lettering's edges clean. */
const SCALE = 2;
/**
 * The congregation photo on the card, in card pixels. It keeps its 2:1 shape
 * and is never cropped: everyone in it stays in it.
 */
const PHOTO = { width: 680, height: 340 };

const dataUrl = (type, bytes) => `data:${type};base64,${bytes.toString('base64')}`;

/**
 * A card as a web page. It is laid out like the top of the home page: the
 * header's lockup (mark and name), the card's heading set as the home page
 * sets its tagline, with some words picked out, and the congregation photo on
 * a tilted sheet of the logo gradient with the logo's rings behind it
 * (Hero.astro, Rings.astro), all on cream with the sunrise glow. It has few
 * words and sets them large, because a chat app shows the card a quarter of
 * this size.
 */
async function cardPage({ heading, label }) {
  // The site's colour and font tokens, under the names the site gives them.
  const theme = /@theme\s*\{([\s\S]*?)\n\}/.exec(await readFile(themePath, 'utf8'));
  if (!theme) throw new Error('No @theme block found in src/styles/global.css.');

  const fontFaces = await Promise.all(
    FONTS.map(
      async ({ family, weights, woff2 }) =>
        `@font-face { font-family: "${family}"; font-weight: ${weights}; src: url(${dataUrl('font/woff2', await readFile(woff2))}) format("woff2"); }`,
    ),
  );
  // The words are the site's own, but they are written into HTML here, so they are escaped; then *word* is picked out.
  const escape = (text) => text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const lines = heading.map((line) => escape(line).replace(/\*([^*]+)\*/g, '<em>$1</em>')).join('<br>');
  const mark = dataUrl('image/svg+xml', await readFile(markPath));
  const photo = dataUrl(
    'image/png',
    await sharp(photoPath)
      .resize(PHOTO.width * SCALE, PHOTO.height * SCALE)
      .png()
      .toBuffer(),
  );

  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<style>
  ${fontFaces.join('\n  ')}
  :root {${theme[1]}
  }
  * { box-sizing: border-box; margin: 0; }
  html, body { width: ${CARD.width}px; height: ${CARD.height}px; overflow: hidden; }
  body {
    position: relative;
    isolation: isolate;
    background: var(--color-stone-50);
    color: var(--color-stone-900);
    font-family: var(--font-sans);
    -webkit-font-smoothing: antialiased;
    text-rendering: geometricPrecision;
  }
  /* The sunrise glow of Hero.astro. */
  .glow { position: absolute; z-index: -2; border-radius: 50%; filter: blur(64px); }
  .glow-amber { top: -200px; right: -140px; width: 600px; height: 600px; background: color-mix(in srgb, var(--color-accent-300) 28%, transparent); }
  .glow-sun { bottom: -180px; left: -160px; width: 440px; height: 440px; background: color-mix(in srgb, var(--color-sun) 22%, transparent); }

  /* The header's lockup. */
  .lockup { position: absolute; top: 56px; left: 56px; display: flex; align-items: center; gap: 20px; }
  .lockup img { width: 84px; height: 84px; }
  .lockup span { font: 600 46px/1 var(--font-display); letter-spacing: -0.025em; }

  /* Centred on the photo's middle, however many lines the heading has. */
  .tagline { position: absolute; top: 150px; bottom: 30px; left: 56px; display: flex; flex-direction: column; align-items: flex-start; justify-content: center; }
  h1 { font: 600 62px/1.06 var(--font-display); letter-spacing: -0.025em; }
  h1 em { color: var(--color-accent-600); font-style: normal; }
  .where {
    display: inline-flex; align-items: center; gap: 12px; margin-top: 39px; padding: 10px 22px;
    border-radius: 999px; background: var(--color-accent-100); color: var(--color-accent-800);
    font: 700 25px/1.2 var(--font-sans);
  }
  .where::before { content: ""; width: 12px; height: 12px; border-radius: 50%; background: var(--color-accent-500); }

  figure { position: absolute; top: 212px; right: 56px; width: ${PHOTO.width}px; height: ${PHOTO.height}px; }
  .rings { position: absolute; z-index: -1; top: -92px; right: -96px; width: 320px; height: 320px; opacity: 0.8; }
  .sheet {
    position: absolute; inset: 0; border-radius: 28px; transform: rotate(-2deg);
    background: linear-gradient(to right, var(--color-accent-300), var(--color-accent-400), var(--color-accent-500));
  }
  figure img {
    position: relative; display: block; width: 100%; height: 100%; border-radius: 28px;
    box-shadow: 0 20px 25px -5px rgb(27 35 64 / 0.15), 0 8px 10px -6px rgb(27 35 64 / 0.15);
  }
</style>
<div class="glow glow-amber"></div>
<div class="glow glow-sun"></div>
<div class="lockup"><img src="${mark}" alt=""><span>${site.name}</span></div>
<div class="tagline">
  <h1>${lines}</h1>
  <p class="where">${escape(label)}</p>
</div>
<figure>
  <!-- The geometry of Rings.astro. -->
  <svg class="rings" viewBox="0 0 200 200" fill="none" stroke-width="8">
    <circle cx="100" cy="100" r="95" stroke="var(--color-accent-400)"/>
    <circle cx="100" cy="100" r="74" stroke="var(--color-accent-300)"/>
    <path d="M147.6 43.3A74 74 0 0 1 147.6 156.7" stroke="var(--color-sun)"/>
  </svg>
  <div class="sheet"></div>
  <img src="${photo}" alt="">
</figure>
</html>`;
}

/** The first Chrome or Chromium that answers, CHROME_PATH before the usual places. */
async function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    'google-chrome',
    'google-chrome-stable',
    'chromium',
    'chromium-browser',
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      await run(candidate, ['--version']);
      return candidate;
    } catch {
      // Not there: try the next one.
    }
  }
  throw new Error('The share card is drawn by Chrome or Chromium, and neither was found. Install one, or set CHROME_PATH to it.');
}

/**
 * A PNG of the page, CARD-sized times SCALE, from headless Chrome. Chrome is
 * driven over a pipe with the DevTools protocol (one JSON message and a zero
 * byte, each way) and not with its --screenshot flag, which gives no way to
 * wait for the fonts or to learn that one did not load.
 */
async function photograph(html) {
  // Chrome keeps its profile here, so a Chrome that is already open is left alone.
  const profile = await mkdtemp(path.join(tmpdir(), 'cceb-share-card-'));
  const chrome = spawn(
    await findChrome(),
    ['--headless', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
  );
  const [, , , toChrome, fromChrome] = chrome.stdio;
  // Resolves with the exit code, or with the error if Chrome could not be started.
  const exited = new Promise((resolve) => chrome.once('exit', resolve).once('error', resolve));
  // Writing to a Chrome that has gone is reported through `exited`, below.
  toChrome.on('error', () => {});

  const waiting = new Map();
  let unread = '';
  fromChrome.setEncoding('utf8').on('data', (chunk) => {
    unread += chunk;
    for (let end = unread.indexOf('\0'); end !== -1; end = unread.indexOf('\0')) {
      const message = JSON.parse(unread.slice(0, end));
      unread = unread.slice(end + 1);
      const sent = waiting.get(message.id);
      if (!sent) continue; // An event, not an answer.
      waiting.delete(message.id);
      if (message.error) sent.reject(new Error(`Chrome refused ${sent.method}: ${message.error.message}`));
      else sent.resolve(message.result);
    }
  });
  let lastId = 0;
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      waiting.set(++lastId, { method, resolve, reject });
      toChrome.write(`${JSON.stringify({ id: lastId, method, params, sessionId })}\0`);
    });

  const draw = async () => {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Emulation.setDeviceMetricsOverride', { ...CARD, deviceScaleFactor: SCALE, mobile: false }, sessionId);
    const { frameTree } = await send('Page.getFrameTree', {}, sessionId);
    await send('Page.setDocumentContent', { frameId: frameTree.frame.id, html }, sessionId);
    // Both typefaces and both pictures are ready before the photograph: a card in a fallback font is an error, not a result.
    const ready = await send(
      'Runtime.evaluate',
      {
        expression: `Promise.all([...document.fonts].map((font) => font.load()))
          .then(() => Promise.all([...document.images].map((image) => image.decode())))
          .then(() => document.fonts.size)`,
        awaitPromise: true,
      },
      sessionId,
    );
    if (ready.exceptionDetails || ready.result.value !== FONTS.length) {
      throw new Error(`Chrome could not load the card's fonts and pictures: ${JSON.stringify(ready.exceptionDetails ?? ready.result)}`);
    }
    const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
    return Buffer.from(data, 'base64');
  };

  let timer;
  try {
    return await Promise.race([
      draw(),
      exited.then((why) => {
        throw why instanceof Error ? why : new Error(`Chrome stopped (exit code ${why}) before it had drawn the card.`);
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Chrome did not draw the card within a minute.')), 60_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    chrome.kill();
    await exited;
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function buildShareCard(card) {
  const sharePath = file(`public/images/${card.file}`);
  const shot = await photograph(await cardPage(card));
  const { width, height } = await sharp(shot).metadata();
  if (width !== CARD.width * SCALE || height !== CARD.height * SCALE) {
    throw new Error(`Chrome photographed the card at ${width}×${height}, expected ${CARD.width * SCALE}×${CARD.height * SCALE}.`);
  }
  const drawn = await sharp(shot).resize(CARD.width, CARD.height, { kernel: 'lanczos3' }).png().toBuffer();

  // Highest JPEG quality that fits the budget. Colour is kept at full
  // resolution (4:4:4): halved, as JPEG does by default, it smears the edges
  // of orange lettering on cream. Sharp writes no metadata unless asked to,
  // so the result carries no EXIF.
  for (let quality = 92; quality >= 70; quality -= 2) {
    const jpeg = await sharp(drawn).jpeg({ quality, mozjpeg: true, chromaSubsampling: '4:4:4' }).toBuffer();
    if (jpeg.length <= MAX_SHARE_BYTES) {
      await writeFile(sharePath, jpeg);
      return { bytes: jpeg.length, quality };
    }
  }
  throw new Error('Share card does not fit in 300 KB even at quality 70.');
}

/**
 * Match the existing icon exports. Draw extra samples for the small favicon
 * frames (16×) and the larger app marks (4×). Average each square of samples
 * by opacity so transparent pixels don't darken the edges of the rings.
 */
async function renderMark(size, scale) {
  const width = size * scale;
  const source = await sharp(markPath).resize(width).raw().toBuffer();
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const i = ((y * scale + dy) * width + x * scale + dx) * 4;
          const alpha = source[i + 3];
          r += source[i] * alpha;
          g += source[i + 1] * alpha;
          b += source[i + 2] * alpha;
          a += alpha;
        }
      }
      const j = (y * size + x) * 4;
      pixels[j + 3] = Math.round(a / (scale * scale));
      if (pixels[j + 3]) {
        pixels[j] = Math.round(r / a);
        pixels[j + 1] = Math.round(g / a);
        pixels[j + 2] = Math.round(b / a);
      }
    }
  }
  return sharp(pixels, { raw: { width: size, height: size, channels: 4 } })
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();
}

// ── favicon.ico ─────────────────────────────────────────────────────────────

const ICO_SIZES = [16, 32, 48];

/**
 * Minimal ICO container: a 6-byte header, one 16-byte directory entry per
 * image, then the images. Each image is stored as a PNG, which all current
 * browsers read inside an ICO; Sharp cannot write ICO itself.
 */
function encodeIco(frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(frames.length, 4);

  let offset = header.length + 16 * frames.length;
  const entries = frames.map(({ size, png }) => {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size, 0); // width (0 would mean 256)
    entry.writeUInt8(size, 1); // height
    entry.writeUInt8(0, 2); // no palette
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    return entry;
  });

  return Buffer.concat([header, ...entries, ...frames.map((frame) => frame.png)]);
}

async function buildFavicon() {
  const frames = await Promise.all(
    ICO_SIZES.map(async (size) => ({ size, png: await renderMark(size, 16) })),
  );
  const ico = encodeIco(frames);
  await writeFile(icoPath, ico);
  return { bytes: ico.length };
}

// ── Home-screen icons ───────────────────────────────────────────────────────

/** Square PNGs, by their width in px. The 180 px one is what iOS asks for. */
const APP_ICONS = [
  { size: 192, path: file('public/images/app-icon-192.png') },
  { size: 512, path: file('public/images/app-icon-512.png') },
  { size: 180, path: file('public/images/apple-touch-icon.png') },
];
/**
 * The mark at this share of the icon's width. A home screen crops an icon to
 * its own shape, a circle at the tightest, and promises to keep only the
 * middle four fifths, so the mark stays well inside that.
 */
const APP_ICON_MARK = 0.62;

/**
 * The mark on the page's cream, with nothing see-through: iOS paints a
 * transparent icon black.
 */
async function buildAppIcons() {
  const cream = /--color-stone-50:\s*(#[0-9a-f]{6})/i.exec(await readFile(themePath, 'utf8'))?.[1];
  if (!cream) throw new Error('No --color-stone-50 found in src/styles/global.css.');
  for (const { size, path: iconPath } of APP_ICONS) {
    const mark = await renderMark(Math.round(size * APP_ICON_MARK), 4);
    await sharp({ create: { width: size, height: size, channels: 3, background: cream } })
      .composite([{ input: mark, gravity: 'centre' }])
      .png({ compressionLevel: 9, adaptiveFiltering: true })
      .toFile(iconPath);
  }
}

// ── Run ─────────────────────────────────────────────────────────────────────

for (const card of Object.values(shareCards)) {
  const share = await buildShareCard(card);
  const shareMeta = await sharp(file(`public/images/${card.file}`)).metadata();
  if (shareMeta.width !== CARD.width || shareMeta.height !== CARD.height) {
    throw new Error(`Share card ${card.file} is ${shareMeta.width}×${shareMeta.height}, expected 1200×630.`);
  }
  console.log(
    `public/images/${card.file}  ${shareMeta.width}×${shareMeta.height}  ${share.bytes} bytes  (JPEG quality ${share.quality})`,
  );
}

const favicon = await buildFavicon();
console.log(`public/favicon.ico  ${ICO_SIZES.join('/')} px  ${favicon.bytes} bytes`);

await buildAppIcons();
console.log(`public/images/app-icon-*.png and apple-touch-icon.png  ${APP_ICONS.map(({ size }) => size).join('/')} px`);
