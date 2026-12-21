// Tests for scripts/check-dist.mjs, which checks the built pages against the
// site's conventions for links, button labels and images. Each case is a scrap
// of built HTML. No dependencies, no network and no build: `npm test`.
//
// This file is not part of the site's build.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { checkHomePage, checkPage } from '../scripts/check-dist.mjs';

const NOTICE = '<span class="sr-only"> (opens in new tab)</span>';
const external = (inside, attributes = '') =>
  `<a href="https://www.youtube.com/watch?v=fyN3-sZGta4" target="_blank" rel="noopener noreferrer" ${attributes}>${inside}</a>`;
const fine = (html) => assert.deepEqual(checkPage(html), [], html);
const wrong = (html, about) => {
  const problems = checkPage(html);
  assert.equal(problems.length, 1, `${html}\n${problems.join('\n')}`);
  assert.match(problems[0], about);
};

describe('a link to another website', () => {
  test('as ExternalLink writes it', () => {
    fine(external(`Watch on YouTube${NOTICE}`));
    fine(external('Opens YouTube in a new tab'));
    fine(external('<img src="/a.webp" alt="" width="4" height="3">', 'aria-label="Play the sermon on YouTube (opens in new tab)"'));
    fine(external(`<img src="/a.webp" alt="Christmas service, December 24" width="4" height="3">${NOTICE}`));
  });

  test('written as a plain <a>: it would open in the same tab', () => {
    wrong('<a href="https://open.spotify.com/playlist/x">Open in Spotify</a>', /ExternalLink\.astro/);
    wrong(`<a href="https://open.spotify.com/playlist/x" target="_blank">Open in Spotify${NOTICE}</a>`, /ExternalLink\.astro/);
    wrong(`<a href="https://open.spotify.com/playlist/x" target="_blank" rel="noopener">Open in Spotify${NOTICE}</a>`, /ExternalLink\.astro/);
  });

  test('a name that does not say it opens a new tab', () => {
    wrong(external('Watch on YouTube'), /does not say so/);
    // The label replaces the link's text, hidden notice included.
    wrong(external(`Watch${NOTICE}`, 'aria-label="Play the sermon on YouTube"'), /does not say so/);
  });

  test('a name that says it twice', () => {
    wrong(external(`Opens Church Center in a new tab${NOTICE}`), /notice=\{false\}/);
  });
});

describe('a link within the site', () => {
  test('pages, anchors, redirects, files, mailto: and the site’s own address stay in the same tab', () => {
    fine('<a href="/visit/">Plan your visit</a>');
    fine('<a href="#kids">Kids</a>');
    fine('<a href="/give">Give</a>');
    fine('<a href="/_astro/congregation.abc.webp">View larger</a>');
    fine('<a href="mailto:office@christcentraleastbay.com">Reach out</a>');
    fine('<a href="https://www.christcentraleastbay.com/about/">About</a>');
  });

  test('given a target', () => {
    wrong('<a href="/give" target="_blank" rel="noopener noreferrer">Give</a>', /stays in the same tab/);
    wrong('<a href="mailto:office@christcentraleastbay.com" target="_blank">Reach out</a>', /stays in the same tab/);
  });
});

describe('button labels', () => {
  test('sentence case, and names keep their capitals', () => {
    fine('<a href="/visit/" class="btn">Plan your visit</a>');
    fine('<a href="/this-week/" class="btn btn-outline">Go to This Week</a>');
    fine(external(`Watch on YouTube${NOTICE}`, 'class="btn"'));
    fine(external(`Read the Westminster Standards${NOTICE}`, 'class="inline-flex rounded-full px-9"'));
    fine('<button type="submit" class="btn">Sign up</button>');
    fine('<button type="button" aria-label="Next announcement"><svg><title>Next</title></svg></button>');
  });

  test('title case', () => {
    wrong('<a href="/visit/" class="btn">Plan Your Visit</a>', /not in sentence case \("Your"\)/);
    wrong(external(`Get Directions${NOTICE}`, 'class="btn"'), /not in sentence case \("Directions"\)/);
    wrong('<button type="submit" class="btn">Sign Up</button>', /not in sentence case \("Up"\)/);
  });

  test('a link that is not a button is not held to it: page names keep their capitals', () => {
    fine('<a href="/visit/" class="link-inline">Plan Your Visit</a>');
    fine('<a href="/this-week/#reimbursements">Member Reimbursements</a>');
  });
});

describe('images', () => {
  test('alt text, even if empty, and intrinsic dimensions', () => {
    fine('<img src="/a.webp" alt="The congregation outside the church" width="1200" height="800" loading="lazy">');
    fine('<img src="/a.webp" alt width="1200" height="800">');
    wrong('<img src="/a.webp" width="1200" height="800">', /no alt attribute/);
    wrong('<img src="/a.webp" alt="">', /no width and height/);
  });
});

describe('the home page', () => {
  const sermon = '<a href="https://www.youtube.com/watch?v=fyN3-sZGta4">Watch</a>';
  const email = '<a class="link-inline" href="https://mailchi.mp/54f6a0113e29/newsletter">Read the full newsletter</a>';

  test('holds what the rebuild Worker looks for', () => {
    assert.deepEqual(checkHomePage(sermon + email), []);
    assert.match(checkHomePage(email).join(), /latest sermon/);
    assert.match(checkHomePage(sermon).join(), /newest church email/);
    assert.equal(checkHomePage('<p>Nothing this week.</p>').length, 2);
  });
});
