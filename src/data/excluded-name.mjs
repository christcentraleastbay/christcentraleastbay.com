// One name must never appear on the site. This module is the only place it is
// written: the feed readers (announcements.ts and sermons.ts) use it to skip
// items that mention the name, and scripts/check-dist.mjs uses it to fail a
// build whose output contains it. It is plain JavaScript so that script can
// import it without a build step, and it is only run at build time, so the
// pattern itself is never shipped.

// Characters that take up no space and could hide inside the name: soft hyphen,
// zero-width space and joiners, word joiner, byte order mark.
const INVISIBLE = /[­​-‍⁠﻿]/g;
// Anything that is not a letter or a digit counts as a gap between words:
// spaces of every kind, hyphens and dashes, underscores, "#", punctuation.
const SEPARATORS = /[^\p{L}\p{N}]+/gu;

/**
 * Matched against normalized text (see `normalize`), so case, spacing and
 * hyphenation are already evened out. The place name alone is enough, joined
 * or apart, whatever follows it ("... Baptist", "... Church", a hashtag); the
 * initials only count as a word of their own.
 */
const EXCLUDED = /thousand ?oaks|\btobc\b/;

/**
 * Lower-case text with compatibility forms folded (a non-breaking space
 * becomes a space, full-width letters become plain ones), invisible
 * characters removed, and every run of separators reduced to one space.
 *
 * @param {string} text
 */
export function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replace(INVISIBLE, '').replace(SEPARATORS, ' ');
}

/**
 * Where the excluded name starts in already-normalized text, or -1.
 *
 * @param {string} normalized
 */
export function findExcludedName(normalized) {
  return normalized.search(EXCLUDED);
}

/**
 * Whether any of the given texts mentions the excluded name.
 *
 * @param {...string} texts
 */
export function mentionsExcludedName(...texts) {
  return texts.some((text) => findExcludedName(normalize(text)) !== -1);
}
