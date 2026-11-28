/**
 * Rebuilds the two generated brand assets from artwork already in the repo:
 *
 *   public/images/og-share.jpg  1200×630 social share card (og:image / twitter:image)
 *   public/favicon.ico          16/32/48 px icon for clients that fetch /favicon.ico
 *
 * Run from the repo root after `npm ci` (Sharp ships with Astro, so it is
 * already in node_modules):
 *
 *   node scripts/build-share-assets.mjs
 *
 * Everything is deterministic and uses only existing imagery: the congregation
 * photo, the logo mark, and the lettering from the wordmark. Nothing is drawn
 * with fonts, so the output does not depend on what is installed locally, and
 * no intermediate files are written. The share card is a JPEG because a
 * photograph this size cannot fit the 300 KB budget as a PNG, and several
 * scrapers do not accept WebP.
 */
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = new URL('../', import.meta.url);
const file = (path) => fileURLToPath(new URL(path, root));

const photoPath = file('src/assets/congregation.webp');
const markPath = file('public/images/cceb-logo-mark.png');
const wordmarkPath = file('public/images/cceb-wordmark.png');
const sharePath = file('public/images/og-share.jpg');
const icoPath = file('public/favicon.ico');

// ── Share card ──────────────────────────────────────────────────────────────

const CARD = { width: 1200, height: 630 };
const MAX_SHARE_BYTES = 300 * 1000;

/**
 * Crop of the 2800×1400 photo. The full height is kept (the front row sits on
 * the bottom edge), so only 133 px of width has to go. Most of it comes off
 * the left, which is bare wall and floor beside the toddler in the white
 * dress; the rest off the right, where the frame already ends at a shoulder.
 */
const CROP = { left: 95, top: 0, width: 2667, height: 1400 };

/**
 * Lockup in the band of wall and ceiling above the back row, mirroring the
 * site header: the logo mark on a white disc, then the name lettering.
 */
const LOCKUP = { top: 20, discSize: 100, markSize: 82, gap: 28, textWidth: 480 };

/** Scrim colour: stone-950 from src/styles/global.css. */
const SCRIM = '#181818';

/**
 * The lettering ("CHRIST CENTRAL" and the "EAST BAY" rule line) cut out of the
 * wordmark and recoloured white. The wordmark's orange gradient is drawn for
 * light backgrounds, so only its alpha (the letter shapes) is reused here.
 */
async function whiteLettering(width) {
  const { data, info } = await sharp(wordmarkPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  // The wordmark stacks three blocks separated by empty rows: the mark, the
  // name, and the "East Bay" line. Find them from the alpha channel.
  const inked = (y) => {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3] > 16) return true;
    }
    return false;
  };
  const blocks = [];
  for (let y = 0, start = -1; y <= info.height; y++) {
    const on = y < info.height && inked(y);
    if (on && start < 0) start = y;
    if (!on && start >= 0) {
      blocks.push({ top: start, bottom: y });
      start = -1;
    }
  }
  if (blocks.length !== 3) {
    throw new Error(`Expected 3 stacked blocks in the wordmark, found ${blocks.length}.`);
  }

  const top = blocks[1].top;
  const height = blocks[2].bottom - top;
  const white = Buffer.alloc(info.width * height * 4, 255);
  for (let i = 0; i < info.width * height; i++) {
    white[i * 4 + 3] = data[(top * info.width + i) * 4 + 3];
  }
  return sharp(white, { raw: { width: info.width, height, channels: 4 } })
    .resize({ width })
    .png()
    .toBuffer({ resolveWithObject: true });
}

async function buildShareCard() {
  const lettering = await whiteLettering(LOCKUP.textWidth);
  const mark = await sharp(markPath).resize(LOCKUP.markSize, LOCKUP.markSize).png().toBuffer();

  const lockupWidth = LOCKUP.discSize + LOCKUP.gap + lettering.info.width;
  const left = Math.round((CARD.width - lockupWidth) / 2);
  const centerY = LOCKUP.top + LOCKUP.discSize / 2;
  const discRadius = LOCKUP.discSize / 2;
  const markInset = (LOCKUP.discSize - LOCKUP.markSize) / 2;

  // Dark at the top where the lockup sits, clear by the time it reaches the
  // pews, so faces keep their natural tone.
  const overlay = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD.width}" height="${CARD.height}">
      <defs>
        <linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="${SCRIM}" stop-opacity="0.92"/>
          <stop offset="0.19" stop-color="${SCRIM}" stop-opacity="0.78"/>
          <stop offset="0.3" stop-color="${SCRIM}" stop-opacity="0.28"/>
          <stop offset="0.43" stop-color="${SCRIM}" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#scrim)"/>
      <circle cx="${left + discRadius}" cy="${centerY}" r="${discRadius}" fill="#fff"/>
    </svg>`,
  );

  const card = await sharp(photoPath)
    .extract(CROP)
    .resize(CARD.width, CARD.height, { fit: 'cover' })
    .composite([
      { input: overlay, left: 0, top: 0 },
      {
        input: mark,
        left: Math.round(left + markInset),
        top: Math.round(LOCKUP.top + markInset),
      },
      {
        input: lettering.data,
        left: left + LOCKUP.discSize + LOCKUP.gap,
        top: Math.round(centerY - lettering.info.height / 2),
      },
    ])
    .png()
    .toBuffer();

  // Highest JPEG quality that fits the budget. Sharp writes no metadata
  // unless asked to, so the result carries no EXIF.
  for (let quality = 88; quality >= 60; quality -= 2) {
    const jpeg = await sharp(card).jpeg({ quality, mozjpeg: true }).toBuffer();
    if (jpeg.length <= MAX_SHARE_BYTES) {
      await writeFile(sharePath, jpeg);
      return { bytes: jpeg.length, quality };
    }
  }
  throw new Error('Share card does not fit in 300 KB even at quality 60.');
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
  // Downscale from the 192 px logo mark (the same artwork as favicon.png)
  // so each size is resampled once from the largest source.
  const frames = await Promise.all(
    ICO_SIZES.map(async (size) => ({
      size,
      png: await sharp(markPath)
        .resize(size, size, { kernel: 'lanczos3' })
        .ensureAlpha()
        .png({ compressionLevel: 9, palette: false })
        .toBuffer(),
    })),
  );
  const ico = encodeIco(frames);
  await writeFile(icoPath, ico);
  return { bytes: ico.length };
}

// ── Run ─────────────────────────────────────────────────────────────────────

const share = await buildShareCard();
const shareMeta = await sharp(sharePath).metadata();
if (shareMeta.width !== CARD.width || shareMeta.height !== CARD.height) {
  throw new Error(`Share card is ${shareMeta.width}×${shareMeta.height}, expected 1200×630.`);
}
console.log(
  `public/images/og-share.jpg  ${shareMeta.width}×${shareMeta.height}  ${share.bytes} bytes  (JPEG quality ${share.quality})`,
);

const favicon = await buildFavicon();
console.log(`public/favicon.ico  ${ICO_SIZES.join('/')} px  ${favicon.bytes} bytes`);
