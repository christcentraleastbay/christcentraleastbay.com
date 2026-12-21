// Makes the site's own copies of the newest newsletter's graphics.
//
// The graphics are exported straight from design tools and uploaded to
// Mailchimp as they are: 1920 or 2000 px wide and 0.4 to 2.3 MB each, so one
// newsletter's worth is around 7 MB. Each one is downloaded once when the site
// is built and re-encoded with Sharp as WebP at a few widths, which brings a
// whole newsletter under 1 MB at the largest size and far less on a phone.
// The files are published by src/pages/announcement-graphics/[file].webp.ts.
//
// Sharp only resizes and re-encodes here. Nothing is cropped, so every graphic
// keeps its own shape.
import { createHash } from 'node:crypto';
import { fetchFile } from './feed.ts';

export interface PreparedImage {
  /** The widest file, for the <img> src. */
  src: string;
  /** Every file with its width, for the <img> srcset. */
  srcset: string;
  /** Size of the widest file in pixels. */
  width: number;
  height: number;
  /** The files to publish: name (as in src and srcset, without the directory) and contents. */
  files: Map<string, Buffer>;
}

/** Where the files are published. Keep in step with the route's folder name and the rule in public/_headers. */
const DIRECTORY = '/announcement-graphics/';
/**
 * A slide is at most 768 CSS px wide (see AnnouncementsCarousel.astro), so the
 * widest file is twice that for high-density screens. A graphic narrower than
 * a width is never enlarged to it.
 */
const WIDTHS = [480, 768, 1152, 1536];
/** These graphics are mostly lettering on flat colour. 82 keeps its edges clean at about a tenth of the original size. */
const QUALITY = 82;

/** The formats an email can show. Sharp would also accept SVG and others, which have no business here. */
const FORMATS = new Set(['jpeg', 'png', 'gif', 'webp']);
// Smaller or more stretched than this and the image is a divider, a banner strip or an icon, not a graphic.
// One of those under the email's "Announcements" heading fails the build; it is not passed over.
const MIN_WIDTH = 400;
const MIN_HEIGHT = 200;
const MIN_RATIO = 0.4;
const MAX_RATIO = 3;
/** Refuses an image that would take too much memory to decode. A 5712×4284 phone photo is 24 million. */
const MAX_PIXELS = 60_000_000;

/**
 * Downloads one graphic and returns its optimized files. Throws if it cannot
 * be downloaded, is not an image, or is not the size and shape of a graphic.
 * Any of those fails the build: announcements.ts does not leave a graphic out.
 */
export async function prepareImage(url: string, label: string): Promise<PreparedImage> {
  const data = await fetchFile(url, label);
  // Imported here, not at the top, so that a missing or broken Sharp fails as a graphic does, with the error announcements.ts gives, and the tests never load it.
  const { default: sharp } = await import('sharp');
  const open = () => sharp(data, { limitInputPixels: MAX_PIXELS });

  const meta = await open().metadata();
  if (!meta.format || !FORMATS.has(meta.format)) throw new Error(`not a supported image (${meta.format})`);
  // EXIF orientations 5 to 8 lie on their side; rotate() below stands them up, which swaps the sides.
  const sideways = (meta.orientation ?? 1) >= 5;
  const fullWidth = sideways ? meta.height : meta.width;
  const fullHeight = sideways ? meta.width : meta.height;
  const ratio = fullWidth / fullHeight;
  if (fullWidth < MIN_WIDTH || fullHeight < MIN_HEIGHT || ratio < MIN_RATIO || ratio > MAX_RATIO) {
    throw new Error(`${fullWidth}×${fullHeight} is not the size or shape of a graphic`);
  }

  const largest = Math.min(fullWidth, WIDTHS[WIDTHS.length - 1]);
  const widths = [...WIDTHS.filter((width) => width < largest), largest];
  const files = new Map<string, Buffer>();
  const sources: string[] = [];
  let src = '';
  let height = 0;
  for (const width of widths) {
    // rotate() with no angle applies the EXIF orientation. Sharp drops all metadata from its output by default.
    const { data: webp, info } = await open()
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: QUALITY, smartSubsample: true })
      .toBuffer({ resolveWithObject: true });
    // Named by content, so a file can be cached for good: a changed graphic gets a new name.
    const name = `${createHash('sha256').update(webp).digest('hex').slice(0, 16)}-${width}.webp`;
    files.set(name, webp);
    src = DIRECTORY + name;
    height = info.height;
    sources.push(`${src} ${info.width}w`);
  }
  return { src, srcset: sources.join(', '), width: largest, height, files };
}
