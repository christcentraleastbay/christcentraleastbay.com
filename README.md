# christcentraleastbay.com

An [Astro 7](https://astro.build/) static site deployed on
[Cloudflare Workers](https://developers.cloudflare.com/workers/) using
[Static Assets](https://developers.cloudflare.com/workers/static-assets/).

## Requirements

- Node.js 24+

## Editing the site

Styling uses [Tailwind CSS v4](https://tailwindcss.com/) (via `@tailwindcss/vite`);
theme tokens live in `src/styles/global.css`. Site-wide content — service times,
address, contact info, staff, and ministries — lives in `src/data/site.ts`; page
prose lives in `src/pages/*.astro`. Shared layout is in `src/layouts/BaseLayout.astro`
and `src/components/`.

Images and optimized video assets live in `public/images/` and `public/media/`;
Astro copies them into `dist/` during the build. Path-level redirects belong in
`public/_redirects`.

## Service schedule changes

Sunday service times live in one place, `src/data/site.ts`: `baseSundayServices`
is the starting schedule, and the entry in `sundayScheduleChanges` replaces it
from a given Sunday. Beginning January 31, 2027 there are two services, at 9:30
and 11:00 AM, with nursery and children's ministry during the first. Pages, the
meta description, and the structured data all take their times from this data,
so change times there and nowhere else.

- **The build date picks the schedule.** A build uses the schedule in effect on
  the day it runs, in Pacific time. Before the change, the home page and the
  I'm New page also show a short announcement of it.
- **Stale builds correct themselves.** The site is only rebuilt now and then, so
  a page built before the change also carries the two-service text, hidden. A
  small script in the `<head>` (`src/layouts/BaseLayout.astro`) checks the
  visitor's clock in Pacific time and, from the change date on, shows the new
  text and hides the old text and the announcement. The meta description and
  structured data stay as built until the next rebuild; the rebuild Worker
  runs one early on January 31.
- **Preview another date.** Set `SITE_BUILD_DATE=YYYY-MM-DD` to build as if it
  were that day in Pacific time, for example
  `SITE_BUILD_DATE=2027-01-31 npm run build`. An invalid value fails the build.
  Leave it unset for normal builds.
- **End times are placeholders.** The end times of the two services are not yet
  confirmed. They are used only by the structured data and are written only in
  `sundayScheduleChanges` (the `end` values); update them there.
- **Later changes need the text updated.** The page text is written for this
  one change: one service before it, and two after it with children's ministry
  at the first. The sentences are plain template strings next to `schedule` in
  `src/data/site.ts`, with the times filled in from the data. Changing a time
  needs no other edit. A further schedule change does: add its entry to
  `sundayScheduleChanges` in date order (the structured data follows every
  entry), rewrite that before and after text for it, and add a cron trigger
  for its date to the rebuild Worker and redeploy it.

## Announcements

The "Latest announcements" section of the home page (`/#announcements`) is a
carousel of the announcement graphics from the church's newest email, with
links to that email and to the archive of all of them. Everything is read from
the church's public Mailchimp archive feed when the site is built, so the
section is as current as the last build.

- **Which pictures are shown.** Only the graphics under the email's
  "ANNOUNCEMENTS" heading, in the email's order. The logo above it and the
  photos under "MINISTRY SPOTLIGHT" are left out, and so are Mailchimp's own
  badge, icons, and anything not uploaded to the church's Mailchimp account.
  The rules are at the top of `src/data/newsletter.ts`. If that heading is
  ever renamed so that it no longer contains the word "Announcements", no
  graphics are found; change `SECTION_HEADING` there to match.
- **Links and alt text come from the email.** A graphic that is a link in the
  email (to a sign-up form, say) is the same link on the site. Its alt text is
  the email's own if it has any. The church's emails leave it empty, so the
  site uses the opening of the paragraph under the graphic instead. Writing
  alt text for a graphic in Mailchimp is the way to choose its wording here.
- **The site serves its own copies.** The graphics are 0.4 to 2.3 MB each as
  uploaded to Mailchimp. The build downloads them and re-encodes them with
  Sharp as WebP at up to four widths (`src/data/announcement-images.ts`),
  about a tenth of the size, and publishes them under
  `/announcement-graphics/` with content-hashed names
  (`src/pages/announcement-graphics/[file].webp.ts`). Nothing is cropped.
  These files are not in the repository; each build makes them again.
- **The carousel works without JavaScript.** It is a strip that scrolls
  sideways and stops on each slide, so it can be swiped, scrolled, or moved
  with the arrow keys as it is. A small inline script
  (`src/components/AnnouncementsCarousel.astro`) adds the previous and next
  buttons and the "2 of 5" counter, and keeps the slides that are out of view
  out of the tab order. It never moves by itself.
- **If something is unavailable, the build still succeeds.** A failed read is
  tried once more. A graphic that cannot be downloaded is left out. If the
  newest email has no announcement graphics (a one-off notice, for example),
  or none could be downloaded, the section lists the 4 latest emails instead.
  If the feed itself cannot be read, the section shows only a link to the
  archive.
- **The link to the newest email must stay.** The rebuild Worker (see below)
  looks for that link in the live home page to decide whether the site needs
  rebuilding. `src/components/LatestAnnouncements.astro` writes it in every
  case in which the feed was read. The Worker picks the newest email by the
  same rules as `parseFeed()` in `src/data/announcements.ts`, so a change to
  those rules has to be made in both places.

## Latest sermon

The "Hear the Word" section of the home page shows the most recent sermon
recording, in a card with the service date and a player. `src/data/sermons.ts`
fetches the church's public YouTube channel feed
(`https://www.youtube.com/feeds/videos.xml?channel_id=UCvhuz5grC86grnTHLpHE11Q`,
no API key) when the site is built, so the card is as current as the last
build.

- **Only sermon recordings count.** The feed holds the channel's 15 or so most
  recent videos of every kind. A video is used only if its title starts with a
  date and "Sunday Service", for example `2026-12-06 Sunday Service`. A
  recording titled any other way is not picked up.
- **The date comes from the title.** Recordings are uploaded days after the
  service, so the card shows the date in the title, not the upload time, and
  the newest of those dates is the latest sermon. The feed names no speaker or
  series, so the card shows none: its title is always "Sunday Service", and
  anything after those words in the video's title is not shown.
- **The player loads on request.** The page itself loads only the video's
  thumbnail from YouTube. Pressing play swaps in the privacy-enhanced
  (`youtube-nocookie.com`) player. Without JavaScript the play control is a
  plain link to the video on YouTube, like the "Watch this sermon on YouTube"
  link under it.
- **If the feed is unavailable** after one retry, or holds no sermon recording,
  the build still succeeds and the section shows the preaching clip in place of
  the card, as it did before this feature.

## Sunday worship playlist

The "Sing with us this Sunday" section of the home page (`/#worship`) embeds
the church's Spotify playlist of worship songs, so people can listen to the
coming Sunday's songs before the service. The I'm New page links to it.

- **Nothing to update on the site.** The worship team keeps the coming
  Sunday's four songs at the top of the playlist, ahead of the songs from
  earlier weeks. Spotify's player reads the playlist live and lists it in
  order, so a change made in Spotify shows without a rebuild. The page text
  says the top four songs are this Sunday's set; change it in
  `src/pages/index.astro` if that number ever changes.
- **The playlist is set in one place.** Its id is in
  `src/components/WorshipPlaylist.astro`, which builds both the player and the
  "Open in Spotify" link from it.
- **The player loads as it nears the screen.** It is a lazy-loaded iframe from
  `open.spotify.com`, so Spotify is not contacted until a visitor scrolls close
  to the section. Visitors who are not signed in to Spotify hear previews of
  each song; the link opens the full playlist in Spotify.

## Sister church note

The home page (just under the service band) and the I'm New page (under the
map) carry a small note for guests in San Francisco or on the Peninsula,
pointing them to our sister church, Christ Central SF. The note is
`src/components/SisterChurchNote.astro`; the church's name, link, service
times, venue, and address are `sisterChurch` in `src/data/site.ts`. They were
copied from christcentralsf.com and are not read from it, so update them by
hand if that church's times or location change. They are separate from our own
Sunday schedule and are not affected by its changes.

## Development

```bash
npm ci
npm run dev
npm test
```

`npm run dev` and a local `npm run build` read the latest sermon and the
announcements from a snapshot in the repository, not from YouTube and
Mailchimp; see the next section. `npm test` runs the tests in `test/` with
Node's own test runner.

## Feed snapshot

`src/data/snapshots/` holds a copy of everything the home page reads from
other services when the site is built: the YouTube channel feed, the Mailchimp
archive feed (with the newest email in it), and that email's announcement
graphics. Local work is built from it, so the dev server and a local build
need no network, are not slowed or broken by an outage, and always show the
same sermon and carousel. `manifest.json` in that folder maps each address the
site reads to its file.

- **Two modes.** `live` reads the services, as every build did before.
  `snapshot` answers the same reads from the folder and never uses the
  network. `src/data/feed-mode.ts` chooses, `src/data/feed.ts` is the one
  place that reads either way, and the dev server and the build say which
  mode they are in when they start ("Reading the live feeds" or "Reading the
  feed snapshot").
- **The `FEEDS` flag.** `FEEDS=live npm run dev` (or `npm run build`) reads
  the live services from your own machine. `FEEDS=snapshot` asks for the
  snapshot. Any other value stops the build with an error.
- **Production is always live.** With no flag, the snapshot is used only when
  nothing marks the build as a CI build. It is live if `CI`,
  `CONTINUOUS_INTEGRATION` or `GITHUB_ACTIONS` is set, or any variable whose
  name starts with `WORKERS_CI` or `CF_PAGES`. Cloudflare Workers Builds sets
  `CI=true`, `WORKERS_CI=1`, `WORKERS_CI_BRANCH`, `WORKERS_CI_COMMIT_SHA` and
  `WORKERS_CI_BUILD_UUID` for every build, and GitHub Actions sets `CI` and
  `GITHUB_ACTIONS`, so neither needs any setting, and `FEEDS` should not be
  added to the Workers Builds build variables. `FEEDS=snapshot` in such a
  build is an error that fails it, so the live site cannot be built from the
  snapshot unnoticed. The one build this cannot recognize is one made on your
  own machine to deploy by hand: make that one with
  `FEEDS=live npm run build`.
- **Refreshing it.** `npm run snapshot:refresh`
  (`scripts/refresh-feed-snapshots.mjs`) reads everything live, through the
  site's own code, and rewrites the folder. It keeps only what the site uses:
  the newest email's HTML and not the nine before it, and each carousel
  graphic as one WebP no wider than the carousel shows it (about 1.2 MB in
  all, against about 8 MB as downloaded). Counters and times that change on
  every read are left out, so running it again with nothing new upstream
  changes no file. Each read is tried six times, because YouTube's feed
  answers 503 now and then. If a read still fails, or the result is not
  usable (no "Sunday Service" recording, or a newest email with no
  announcement graphics), it exits with an error and leaves the folder as it
  was; run it again later. Commit the folder after a successful run.
- **When to refresh.** When local work should show a newer sermon or
  newsletter, and after changing what the site reads or how
  (`src/data/sermons.ts`, `announcements.ts`, `newsletter.ts`,
  `announcement-images.ts`, `feed.ts`). The live site never reads the
  snapshot, so there is no need to keep it current week by week, and every
  refresh with new graphics adds about 1 MB to the repository's history.

## Build

```bash
npm run build
npm run preview
```

A build on your own machine is made from the feed snapshot (see above).

## Cloudflare Workers deployment

Deployment is driven by [`wrangler.jsonc`](./wrangler.jsonc), which serves the
built `dist/` directory directly as an asset-only Worker. There is no application
Worker script.

Cloudflare Workers Builds is connected to the GitHub repository and uses:

- **Build command**: `npm run build`
- **Production deploy command**: `npx wrangler deploy`
- **Non-production preview command**: `npx wrangler versions upload`

Pushes to `main` build and deploy automatically; pull requests get preview URLs.
Pages are pre-rendered at build time and served as static assets from Cloudflare's edge.

A separate Worker in [`workers/monthly-rebuild/`](./workers/monthly-rebuild/)
rebuilds the site through a Workers Builds deploy hook, so build-time content
such as the newest announcement graphics, the latest sermon, upcoming Sunday dates,
and service times stays current. It runs on three schedules:

- **Every hour** it checks the YouTube and Mailchimp feeds against the live
  home page, and rebuilds only if the newest sermon recording or the newest
  announcement is not on the page yet. A new one normally appears within
  about an hour of being published.
- **Every Wednesday evening** (Pacific time) it rebuilds whatever has
  happened. This is the safety net for anything the hourly check missed, and
  it keeps the Sunday dates current, so there is no separate monthly rebuild.
- **On January 31** it rebuilds for the 2027 service schedule change.

The "monthly" in its name is historical. It is deployed on its own: merging to
`main` does not redeploy it, so a change to its code or schedule takes effect
only after `npx wrangler deploy` is run in its folder. See its README for
setup and for how the hourly check works.

The apex-to-`www` and HTTP-to-HTTPS redirects are configured as Cloudflare zone
rules. Site path redirects, such as `/give`, are version-controlled in
[`public/_redirects`](./public/_redirects).

Response headers are version-controlled in [`public/_headers`](./public/_headers):
site-wide security headers, a one-year immutable cache for the content-hashed
`/_astro/` build assets and `/announcement-graphics/` files, and a 30-day cache for the unhashed files in
`/images/`, `/media/`, and the root favicons. HTML keeps Cloudflare's default
revalidate-on-every-visit caching. Because those unhashed files are cached for
30 days, rename a replaced image or video if returning visitors need to see it
immediately. Redirects are applied before headers, so `/give` still redirects
and the `Cache-Control` rules do not apply to it, but the site-wide `/*`
security headers are still added to the redirect response.
