// A small reader for the build-time feeds (feed-rules.ts), and the site's one
// decoder of HTML and XML character references: the feeds, the newsletter
// emails (newsletter.ts) and the rebuild Worker's reading of the live page
// (workers/monthly-rebuild/) all use decodeEntities(). The feeds are simple
// and well-formed, so a regular expression is enough and the site needs no
// XML parser dependency.
//
// The Worker bundles this file, so it must stay free of dependencies.

// The names that are decoded. Everything else can only be written as a number
// (&#8217; or &#x2019;). A Map, so only these names are decoded: a plain
// object would also answer to inherited names such as "constructor".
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

/**
 * The text with its character references decoded: the named ones above, and
 * every numeric one. A name that is not known, or a number that is not a
 * character, is left as written. One pass, so "&amp;lt;" becomes "&lt;".
 */
export function decodeEntities(text: string) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] !== '#') return entities.get(code.toLowerCase()) ?? match;
    const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point <= 0x10ffff ? String.fromCodePoint(point) : match;
  });
}

/** Text of the first <name> element, with CDATA unwrapped and entities decoded. */
export function text(xml: string, name: string) {
  const raw = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1] ?? '';
  return decodeEntities(raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim();
}
