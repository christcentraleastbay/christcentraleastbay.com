/**
 * Makes the web-ready WebP of a photograph from its original, which stays
 * outside the repository:
 *
 *   node scripts/prepare-photo.mjs <original> <name> [--width 2400] [--crop left,top,width,height]
 *
 * writes src/assets/<name>.webp, for Astro's <Image> or <Picture> to resize
 * for each screen. The photo is turned upright as the camera recorded,
 * scaled down to the width (never up, and never past 2800 px), encoded at
 * quality 85 and written without the camera's metadata. Nothing is cropped
 * unless --crop says so, in the pixels of the upright photo, as a viewer
 * shows it (for a photo taken on its side, that is after it is turned, not
 * as the file stores it): crop here, in the file, not with CSS, and keep the
 * people at the edges of a group. Nothing is retouched or generated: a face
 * stays as the camera took it.
 *
 * The width is twice the widest the page shows the photo, in CSS pixels, for
 * high-density screens. It prints the shape before and after. Look at both
 * files as well. `npm test` holds what is in src/assets/ to these limits.
 */
import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

const MAX_WIDTH = 2800;
const MAX_BYTES = 1024 * 1024;

/** @param {{ input: string, output: string, width?: number, crop?: { left: number, top: number, width: number, height: number } }} options */
export async function preparePhoto({ input, output, width = 2400, crop }) {
  if (!Number.isInteger(width) || width < 1 || width > MAX_WIDTH) throw new Error(`The width is a whole number of pixels, at most ${MAX_WIDTH}.`);
  let photo = sharp(input).rotate();
  if (crop) photo = sharp(await photo.toBuffer()).extract(crop);
  const original = await sharp(await photo.clone().toBuffer()).metadata();
  await photo.resize({ width, withoutEnlargement: true }).webp({ quality: 85 }).toFile(output);
  const made = await sharp(output).metadata();
  const { size } = await stat(output);
  if (size >= MAX_BYTES) throw new Error(`${output} is ${size} bytes, and a committed photo is under ${MAX_BYTES}. Use a smaller --width.`);
  return { from: `${original.width}×${original.height}`, to: `${made.width}×${made.height}`, bytes: size };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [input, name, ...rest] = process.argv.slice(2);
  const option = (flag) => (rest.includes(flag) ? rest[rest.indexOf(flag) + 1] : undefined);
  if (!input || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name ?? '')) {
    console.error('usage: node scripts/prepare-photo.mjs <original> <name> [--width 2400] [--crop left,top,width,height]\nThe name is lowercase words joined by hyphens, with no extension: congregation-easter.');
    process.exit(2);
  }
  const [left, top, cropWidth, cropHeight] = (option('--crop') ?? '').split(',').map(Number);
  const output = fileURLToPath(new URL(`../src/assets/${name}.webp`, import.meta.url));
  try {
    const result = await preparePhoto({
      input,
      output,
      width: Number(option('--width') ?? 2400),
      crop: option('--crop') ? { left, top, width: cropWidth, height: cropHeight } : undefined,
    });
    console.log(`${result.from} → src/assets/${name}.webp, ${result.to}, ${result.bytes} bytes`);
  } catch (error) {
    console.error(String(error.message ?? error));
    process.exit(1);
  }
}
