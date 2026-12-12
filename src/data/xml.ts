// A small reader for the build-time feeds (announcements.ts and sermons.ts).
// The feeds are simple and well-formed, so a regular expression is enough and
// the site needs no XML parser dependency.

// A Map, so only these names are decoded. A plain object would also answer to
// inherited names such as "constructor".
const entities = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
]);

/** Text of the first <name> element, with CDATA unwrapped and basic entities decoded. */
export function text(xml: string, name: string) {
  const raw = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1] ?? '';
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
      if (code[0] !== '#') return entities.get(code.toLowerCase()) ?? match;
      const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return point <= 0x10ffff ? String.fromCodePoint(point) : match;
    })
    .trim();
}
