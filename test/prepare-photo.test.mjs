// Tests for scripts/prepare-photo.mjs, which makes the committed WebP of a
// photograph from its original. The originals here are drawn by Sharp in a
// temporary folder. No network: `npm test`.
//
// This file is not part of the site's build.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

import sharp from 'sharp';

import { preparePhoto } from '../scripts/prepare-photo.mjs';

const folder = await mkdtemp(path.join(tmpdir(), 'prepare-photo-test-'));
after(() => rm(folder, { recursive: true, force: true }));

/** A 3:2 "camera original" with EXIF: red down its left edge, blue down its right. */
async function original(width, height) {
  const file = path.join(folder, `original-${width}.jpg`);
  const edge = (color) => ({ create: { width: Math.round(width / 10), height, channels: 3, background: color } });
  await sharp({ create: { width, height, channels: 3, background: '#808080' } })
    .composite([
      { input: await sharp(edge('#ff0000')).png().toBuffer(), left: 0, top: 0 },
      { input: await sharp(edge('#0000ff')).png().toBuffer(), left: width - Math.round(width / 10), top: 0 },
    ])
    .jpeg()
    .withExif({ IFD0: { Make: 'Canon', Artist: 'A Photographer' } })
    .toFile(file);
  return file;
}
const pixel = async (file, left) => {
  const { data } = await sharp(file).extract({ left, top: 10, width: 1, height: 1 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return [...data];
};

describe('preparePhoto', () => {
  test('scales down to the width, as WebP, whole, without the camera’s metadata', async () => {
    const output = path.join(folder, 'whole.webp');
    const result = await preparePhoto({ input: await original(3000, 2000), output, width: 1200 });
    const made = await sharp(output).metadata();
    assert.deepEqual([made.format, made.width, made.height], ['webp', 1200, 800]);
    assert.equal(made.exif, undefined);
    assert.deepEqual(result, { from: '3000×2000', to: '1200×800', bytes: result.bytes });
    // Both edges of the frame are still there.
    const [red] = await pixel(output, 5);
    const [, , blue] = await pixel(output, 1194);
    assert.ok(red > 200 && blue > 200, 'the edges of the photo were cut off');
  });

  test('never scales up, and refuses a width past 2800', async () => {
    const input = await original(900, 600);
    const output = path.join(folder, 'small.webp');
    await preparePhoto({ input, output });
    assert.equal((await sharp(output).metadata()).width, 900);
    await assert.rejects(preparePhoto({ input, output, width: 4000 }), /at most 2800/);
  });

  test('crops only when asked, in the upright photo’s pixels', async () => {
    const output = path.join(folder, 'cropped.webp');
    await preparePhoto({ input: await original(3000, 2000), output, width: 1000, crop: { left: 0, top: 0, width: 1500, height: 1500 } });
    const made = await sharp(output).metadata();
    assert.deepEqual([made.width, made.height], [1000, 1000]);
  });

  test('a photo stored on its side is turned first, and cropped as it is then seen', async () => {
    // Stored 3000×2000 with EXIF orientation 6: a viewer shows it 2000×3000, the red edge along the top.
    const input = path.join(folder, 'sideways.jpg');
    await sharp(await original(3000, 2000)).withMetadata({ orientation: 6 }).toFile(input);
    const output = path.join(folder, 'sideways.webp');
    const result = await preparePhoto({ input, output, width: 1000, crop: { left: 0, top: 0, width: 2000, height: 1000 } });
    assert.equal(result.from, '2000×1000');
    const made = await sharp(output).metadata();
    assert.deepEqual([made.width, made.height], [1000, 500]);
    const [red, green, blue] = await pixel(output, 500);
    assert.ok(red > 200 && green < 60 && blue < 60, 'the crop was not taken from the top of the upright photo');
  });
});
