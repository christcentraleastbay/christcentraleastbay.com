// Finds the announcement graphics in one of the church's Mailchimp emails.
//
// This only reads the email's HTML; it fetches nothing. It works on the copy
// of the email inside the archive feed and on the email's web page alike.
//
// The weekly newsletter is laid out the same way every week: the church logo,
// a greeting, a "MINISTRY SPOTLIGHT" heading over candid photos of church
// life, then an "ANNOUNCEMENTS" heading over the announcement graphics, each
// followed by a paragraph about it (a few graphics in a row can share one
// paragraph). A graphic is told apart from everything else by four rules:
//
//   1. It is under a heading that says "Announcements". The logo is above it
//      and so are the spotlight photos, which are pictures of people and were
//      never meant for the home page. An email without that heading has no
//      graphics as far as this file is concerned.
//   2. It is a file uploaded to the church's Mailchimp account, served from
//      mcusercontent.com. Mailchimp's own badge and social icons, tracking
//      pixels and pictures hot-linked from other sites all live elsewhere.
//   3. It is shown at least 200 px wide, which leaves out icons, spacers and
//      signature-sized logos.
//   4. It is not inside an HTML comment. Mailchimp writes every image twice,
//      the second time inside <!--[if mso]> ... <![endif]--> for Outlook.
//
// announcements.ts adds one more check once it has the files: their real
// size and shape.
//
// The email is read with regular expressions, not an HTML parser. That is
// enough for Mailchimp's machine-written markup, and anything unexpected
// leads to fewer graphics, never to an error.

export interface NewsletterGraphic {
  /** The image's address on Mailchimp's CDN, always https. */
  src: string;
  /** The email's own alt text; '' if it gave none or only a file name. */
  alt: string;
  /** Where the graphic links to in the email, if it is a link we can use. */
  href?: string;
  /** The opening of the paragraph that follows the graphic, for use as alt text; '' if there is none. */
  caption: string;
  /** Everything the email says about the graphic (its alt, title, link and following text), for the excluded-name check. */
  context: string;
}

/** Narrower than this on screen and it is an icon, a spacer or a small logo, not a graphic. */
const MIN_DISPLAY_WIDTH = 200;
/** No newsletter so far has had more than six. This only bounds what a strange email could make the build do. */
const MAX_GRAPHICS = 10;
/** Longest caption used as alt text; a longer one is cut at the end of a sentence or word. */
const MAX_CAPTION = 160;

const SECTION_HEADING = /\bannouncements?\b/i;
const IMAGE_HOST = /(^|\.)mcusercontent\.com$/;
// Links on Mailchimp's list server count clicks, or belong to one subscriber
// (unsubscribe, profile). A click-tracking link does not say where it leads,
// and site visitors should not be counted as email clicks, so a graphic with
// such a link is shown without one. The archive copy of an email normally has
// the plain links anyway.
const TRACKING_HOST = /(^|\.)list-manage\.com$/;
// Mailchimp's footer, which must not be taken for the last graphic's caption.
const FOOTER = /unsubscribe|update your preferences|why did i get this|all rights reserved|mailing address/i;
// An alt that is only a file name ("IMG_2041.jpg", "image", a UUID) says nothing.
const FILE_NAME_ALT = /\.(avif|bmp|gif|heic|jpe?g|png|svg|tiff?|webp)$|^(image|img|graphic|photo|picture|screenshot|untitled)?[\s\d_().-]*$|^[\da-f-]{16,}$/i;

// A tag's attributes may hold ">" inside quotes, so the quoted parts are matched whole.
const TAG = /<(\/?)(a|img|h[1-6])\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;

const entities = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
  ['lsquo', '‘'],
  ['rsquo', '’'],
  ['ldquo', '“'],
  ['rdquo', '”'],
  ['ndash', '–'],
  ['mdash', '—'],
  ['hellip', '…'],
]);

function decodeEntities(text: string) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] !== '#') return entities.get(code.toLowerCase()) ?? match;
    const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point <= 0x10ffff ? String.fromCodePoint(point) : match;
  });
}

/** The value of one attribute from a tag's attribute text, entities decoded; '' if absent. */
function attribute(attributes: string, name: string) {
  const match = attributes.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i'));
  return decodeEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
}

/** The readable text in a piece of HTML, one string per paragraph, list item or line. */
function paragraphs(html: string) {
  return html
    .replace(/<br\b[^>]*>|<\/(p|div|li|td|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .split('\n')
    .map((line) => decodeEntities(line).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function imageUrl(raw: string) {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && IMAGE_HOST.test(url.hostname) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** A link from the email, if it is safe and useful to repeat on the site: an absolute http or https address that is not a tracking link. */
function linkUrl(raw: string) {
  try {
    // No base address: a relative link, or a merge tag Mailchimp left unfilled, is not a link.
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    if (url.username || url.password || TRACKING_HOST.test(url.hostname)) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

/** The start of a paragraph, as whole sentences if they fit and whole words if not. */
function shorten(text: string) {
  if (text.length <= MAX_CAPTION) return text;
  let end = 0;
  for (const match of text.matchAll(/[.!?]["”’)]*(?=\s)/g)) {
    const stop = match.index + match[0].length;
    if (stop > MAX_CAPTION) break;
    end = stop;
  }
  if (end > 0) return text.slice(0, end);
  return `${text.slice(0, text.lastIndexOf(' ', MAX_CAPTION - 1)).replace(/[\s,;:–—-]+$/, '')}…`;
}

/**
 * The announcement graphics in an email, in the order they appear. Returns []
 * for an email without an "Announcements" heading or with nothing under it.
 * Never throws.
 */
export function findAnnouncementGraphics(emailHtml: string): NewsletterGraphic[] {
  // Rule 4, and <style> and <script> go too, so their contents are not read as text.
  const html = emailHtml.replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|script)\b[\s\S]*?<\/\1\s*>/gi, '');

  const found: (Omit<NewsletterGraphic, 'caption' | 'context'> & { title: string; end: number })[] = [];
  // Where each graphic's own text stops: at the next graphic, or at the heading that ends the section.
  const textEnds: number[] = [];
  /** The level (1 for <h1>) of the "Announcements" heading we are under, or 0 outside that section. */
  let sectionLevel = 0;
  let headingStart = -1;
  let link: string | undefined;
  const seen = new Set<string>();

  for (const match of html.matchAll(TAG)) {
    const [tag, closing, rawName, attributes] = match;
    const name = rawName.toLowerCase();
    const end = match.index + tag.length;

    if (name === 'a') {
      link = closing ? undefined : linkUrl(attribute(attributes, 'href'));
    } else if (name !== 'img') {
      // A heading. Its text is known when it closes.
      if (!closing) {
        headingStart = end;
        continue;
      }
      if (headingStart === -1) continue;
      const level = Number(name[1]);
      const title = paragraphs(html.slice(headingStart, match.index)).join(' ');
      headingStart = -1;
      if (SECTION_HEADING.test(title)) {
        sectionLevel = level;
      } else if (sectionLevel && level <= sectionLevel) {
        // A heading of the same rank or higher starts a different section. A lower one is a sub-heading here.
        sectionLevel = 0;
        if (textEnds.length < found.length) textEnds.push(match.index);
      }
    } else if (sectionLevel) {
      const src = imageUrl(attribute(attributes, 'src'));
      const width = parseFloat(attribute(attributes, 'width'));
      // Rules 2 and 3. A width that is missing or not in pixels is not held against the image.
      if (!src || seen.has(src) || width < MIN_DISPLAY_WIDTH) continue;
      seen.add(src);
      if (textEnds.length < found.length) textEnds.push(match.index);
      const alt = attribute(attributes, 'alt').replace(/\s+/g, ' ');
      found.push({
        src,
        alt: FILE_NAME_ALT.test(alt) ? '' : alt,
        title: attribute(attributes, 'title'),
        href: link,
        end,
      });
    }
  }

  // Each graphic's text runs to the next graphic. Graphics in a row with nothing
  // between them share the paragraph that follows the last of them.
  const graphics: NewsletterGraphic[] = [];
  let caption = '';
  let following = '';
  for (let i = found.length - 1; i >= 0; i--) {
    const { title, end, ...graphic } = found[i];
    const own = paragraphs(html.slice(end, textEnds[i] ?? html.length));
    if (own.length > 0) {
      following = own.join(' ');
      caption = FOOTER.test(own[0]) ? '' : shorten(own[0]);
    }
    graphics.unshift({
      ...graphic,
      caption,
      context: [graphic.alt, title, graphic.href ?? '', graphic.src, following].join(' '),
    });
  }
  return graphics.slice(0, MAX_GRAPHICS);
}
