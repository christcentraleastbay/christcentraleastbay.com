# christcentraleastbay.com

An [Astro 7](https://astro.build/) static site deployed on
[Cloudflare Workers](https://developers.cloudflare.com/workers/) using
[Static Assets](https://developers.cloudflare.com/workers/static-assets/).

## Requirements

- Node.js 24+

## Pages

| Page | Address | What it holds |
| --- | --- | --- |
| Home | `/` | The welcome, the Sunday facts, a first look at a Sunday, About and Ministries teasers, and a short "This week" strip |
| Visit | `/visit/` | Times, directions, parking, what to expect, kids check-in (`#directions`, `#expect`, `#kids`) |
| About | `/about/` | Story, mission, core values, beliefs, leadership (`#mission`, `#values`, `#beliefs`, `#leadership`) |
| Ministries | `/ministries/` | Every ministry, each with its own anchor (`#kids`, `#youth`, `#college`, `#groups`, `#outreach`), and joining a group |
| Sermons | `/sermons/` | The latest sermon and the other recent recordings |
| This Week | `/this-week/` | For members: announcements, Sunday's songs, the newsletter, reimbursements (`#announcements`, `#songs`, `#newsletter`, `#reimbursements`) |

A topic gets a page of its own when it answers a question someone would search
for or be sent a link to; anchors are for the sections within a page. Header
links only ever point at pages. Contact details are in the footer of every
page (`#contact`).

Visit and Ministries were once `/im-new/` and `/connect/`; both old addresses
redirect (see `public/_redirects`).

## Editing the site

Styling uses [Tailwind CSS v4](https://tailwindcss.com/) (via `@tailwindcss/vite`);
theme tokens live in `src/styles/global.css`. The palette comes from the church
logo: its amber-to-coral gradient and yellow arc, on warm cream, with deep navy
as the dark anchor. The two typefaces, both sans-serif (Outfit for headings, Figtree for text),
are self-hosted through their Fontsource packages, imported in
`src/layouts/BaseLayout.astro`. Site-wide content — service times,
address, contact info, staff, and ministries — lives in `src/data/site.ts`; page
prose lives in `src/pages/*.astro`. Shared layout is in `src/layouts/BaseLayout.astro`
and `src/components/`.

Images and optimized video assets live in `public/images/` and `public/media/`;
Astro copies them into `dist/` during the build. Photos that Astro resizes for
each screen (the congregation and staff photos) live in `src/assets/`.
Path-level redirects belong in `public/_redirects`.

Links to other websites open in a new tab and are written with
`src/components/ExternalLink.astro`; links within the site are plain `<a>`
elements. Button labels are in sentence case. `AGENTS.md` has these
conventions, the encoding settings for the video clips, and the rules for
images.

## Service schedule changes

Sunday service times live in one place, `src/data/site.ts`: `baseSundayServices`
is the starting schedule, and the entry in `sundayScheduleChanges` replaces it
from a given Sunday. Beginning January 31, 2027 there are two services, at 9:30
and 11:00 AM, with nursery and children's ministry during the first. Pages, the
meta description, and the structured data all take their times from this data,
so change times there and nowhere else.

- **The build date picks the schedule.** A build uses the schedule in effect on
  the day it runs, in Pacific time. Before the change, the home page and the
  Visit page also show a short announcement of it.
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

The "Latest announcements" card, in the home page's "This week" strip and on
the This Week page (`/this-week/#announcements`), is a carousel of the
announcement graphics from the church's newest email, with links to that email
and to the archive of all of them. Everything is read from the church's public
Mailchimp archive feed once when the site is built, so both pages show the
same announcements and are as current as the last build.

- **Which pictures are shown.** Only the graphics under the email's
  "ANNOUNCEMENTS" heading, in the email's order. The logo above it and the
  photos under "MINISTRY SPOTLIGHT" are left out, and so are Mailchimp's own
  badge, icons, and anything not uploaded to the church's Mailchimp account.
  The rules are at the top of `src/data/newsletter.ts`. If that heading is
  ever renamed so that it no longer contains the word "Announcements", no
  graphics are found and the build fails (see below); change
  `SECTION_HEADING` there to match.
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
- **Each page tells the carousel how wide its card is.** The card is five of
  the page's twelve columns on the home page and seven on the This Week page.
  Each page passes the card's greatest width to
  `src/components/LatestAnnouncements.astro` (`columnWidth`), which the browser
  uses to choose the size of file to download. Change the number with the
  layout.
- **If the feed is unavailable, the build fails.** A failed read is tried
  twice more, 2 and then 5 seconds later. If the feed still cannot be read, or
  has no church email in it, the build stops with an error that says so, and
  nothing is deployed: the site that is live keeps its announcements. See
  "When a feed is down" below.
- **If the graphics are unavailable, the build fails too.** The carousel is
  all of the newest email's announcement graphics or the build stops: if that
  email has none (a one-off notice with no "ANNOUNCEMENTS" heading, for
  example), or if any one of them cannot be downloaded or prepared, the build
  fails with an error that names the email and each graphic that failed, and
  nothing is deployed. No graphic is left out so that the others can be
  shown, and the card never falls back to a list of emails. See "When a feed
  is down" below for what that means for an email without graphics.
- **The link to the newest email must stay on the home page.** The rebuild
  Worker (see below) looks for that link in the live home page to decide
  whether the site needs rebuilding. `src/components/LatestAnnouncements.astro`
  writes it on every page that is built. Which emails count, and
  which is the newest, is decided by `churchEmails()` in
  `src/data/feed-rules.ts`, which the site and the Worker both import, so
  the rules are written once. After changing them, redeploy the Worker.

The newest announcement and the latest sermon must both stay on the home page:
it is the page the rebuild Worker reads to decide whether a rebuild is due.

## Sermons

The "This week" strip of the home page and the top of the Sermons page show the
most recent sermon recording, in a card with the sermon's title, the service
date and a player. Under it, the Sermons page lists the other sermon recordings
still in the feed, each a link to the video on YouTube. `src/data/sermons.ts` fetches the feed of
the church's public "Sunday Worship Service" playlist on YouTube
(`https://www.youtube.com/feeds/videos.xml?playlist_id=PLVkxP_1Jz5YU`,
no API key) once when the site is built, so both pages are as current as the
last build. The address is `SERMON_FEED_URL` in `src/data/feed-rules.ts`.

- **A recording must be in the playlist.** The playlist holds the service
  recordings and nothing else. A recording that is uploaded to the channel
  but not added to the playlist does not reach the site. The channel's own
  feed (`channel_id=`) was read before. It holds the channel's 15 or so most
  recent videos of every kind, so each live stream, VBS video or other upload
  pushed a sermon recording out of it.
- **The feed still holds only about 15 videos.** YouTube puts the first 15 or
  so videos of a playlist in its feed, in the playlist's order, and there is
  no way to ask for more. So the site shows at most about 15 recordings, and
  which ones depends on how the playlist is ordered on YouTube. Today that
  is newest upload first, so an older service that is uploaded late and added
  to the playlist takes a place from a recording that was uploaded before it.
  Keep the newest recordings among the playlist's first 15: the site cannot
  show one that is further down.
- **Only sermon recordings count.** A video in the feed is used only if its
  title starts with a date and "Sunday Service": `2026-12-06 Sunday Service`,
  or, with the sermon's title, `2026-12-20 Sunday Service | Advent - Sent to
  bring us home`. A recording titled any other way is not picked up, in the
  playlist or not. The rule is `sermonRecordings()` in
  `src/data/feed-rules.ts`, which the rebuild Worker imports too.
- **The date comes from the title.** Recordings are uploaded days after the
  service, so the card shows the date in the title, not the upload time, and
  the newest of those dates is the latest sermon. The feed's own order (the
  playlist's) is not used: `sermonRecordings()` sorts the recordings by that
  service date, newest first.
- **So does the sermon's title.** What follows `Sunday Service |` in the
  video's title is shown as the sermon's title: as the card's heading, in the
  names of its play control and player, and under the date in the list of
  recent sermons. Only the first `|` divides, so a title may have a `|` of its
  own, and the space around it does not matter. A video with no `|` straight
  after "Sunday Service", or with nothing after it, is shown as "Sunday
  Service", as every recording was before; other text after those words, such
  as `(fixed audio)`, still counts as a sermon and is not shown. The title is
  read when the site is built, so a title added to a video that is already on
  the site appears with the next build (the weekly one at the latest).
- **The player loads on request.** The page itself loads only the video's
  thumbnail from YouTube. Pressing play swaps in the privacy-enhanced
  (`youtube-nocookie.com`) player. Without JavaScript the play control is a
  plain link to the video on YouTube, like the "Watch this sermon on YouTube"
  link under it.
- **If the feed is unavailable, the build fails.** A failed read is tried
  twice more, 2 and then 5 seconds later. If the feed still cannot be read, or
  holds no sermon recording, the build stops with an error that says so, and
  nothing is deployed: the site that is live keeps its sermons. See "When a
  feed is down" below.

## Sunday worship playlist

The "Sing with us this Sunday" card on the This Week page (`/this-week/#songs`)
embeds the church's Spotify playlist of worship songs, so people can listen to
the coming Sunday's songs before the service. The home page and the Visit page
link to it.

- **Nothing to update on the site.** The worship team keeps the coming
  Sunday's four songs at the top of the playlist, ahead of the songs from
  earlier weeks. Spotify's player reads the playlist live and lists it in
  order, so a change made in Spotify shows without a rebuild. The page text
  says the top four songs are this Sunday's set; change it in
  `src/pages/this-week.astro` if that number ever changes.
- **The playlist is set in one place.** Its id is in
  `src/components/WorshipPlaylist.astro`, which builds both the player and the
  "Open in Spotify" link from it.
- **The player loads as it nears the screen.** It is a lazy-loaded iframe from
  `open.spotify.com`, so Spotify is not contacted until a visitor scrolls close
  to the section. Visitors who are not signed in to Spotify hear previews of
  each song; the link opens the full playlist in Spotify.

## Sister church note

The home page (at the end of its "Here's what a Sunday looks like" section) and
the Visit page (under the map) carry a small note for guests in San Francisco
or on the Peninsula, pointing them to our sister church, Christ Central SF. The note is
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

`npm test` runs the tests in `test/` and the rebuild Worker's tests in
`workers/monthly-rebuild/test/` with Node's own test runner. They use no
network.

## Local feed cache

Building the site reads the YouTube playlist feed and the Mailchimp
archive feed, and downloads the newest newsletter's graphics (about 8 MB). On
your own machine, `npm run dev` and `npm run build` keep what they read in
`node_modules/.cache/cceb-feeds/`. Git ignores that folder with the rest of
`node_modules/`, so nothing in it is ever committed.

- **Graphics are downloaded once.** Each graphic is saved exactly as it was
  downloaded, under a hash of its address. Later builds and dev server starts
  read it from the folder and re-encode it as before, so the built site is the
  same, byte for byte. A new newsletter has new graphic addresses, so its
  graphics are downloaded the first time they are needed. Nothing needs
  refreshing.
- **Feeds are always read live.** A feed that was read is also saved. If a
  later read fails (YouTube's feed answers 503 now and then), the saved copy
  is used, and a warning in the output says how old it is. With no saved copy
  the build fails, as it does in production, and the dev server answers the
  pages that need the feed with an error, and gives the reason in its output,
  until it is restarted.
- **Production never uses it.** The cache is neither read nor written when
  `CI`, `WORKERS_CI` or `GITHUB_ACTIONS` is set to anything. Cloudflare
  Workers Builds sets `CI=true` and `WORKERS_CI=1` for every build, and GitHub
  Actions sets `CI` and `GITHUB_ACTIONS`, so neither needs any setting. A
  deployed build reads everything live, and during an outage it fails, so
  that the site already deployed stays as it is; it is never built from an old
  feed. The one build this cannot recognize is one made
  on your own machine to deploy by hand: make that one with
  `FEED_CACHE=off npm run build`.
- **Bypassing and clearing it.** `FEED_CACHE=off` before a command reads
  everything live and leaves the folder alone. `rm -rf
  node_modules/.cache/cceb-feeds` clears it, as does `npm ci`, and either is
  always safe. A file not written for 30 days is deleted, so old newsletters'
  graphics do not pile up. A file that is damaged or cut short no longer
  matches the checksum saved beside it, and is downloaded again.

The cache is `src/data/feed-cache.ts`. `fetchFeed` and `fetchFile` in
`src/data/feed.ts` are the only code that reads over the network, and the only
code that uses it.

## When a feed is down

A build needs both feeds, and the announcement graphics in the newest church
email. If the YouTube playlist feed or the Mailchimp archive feed cannot be
read, or is read and has no sermon recording or no church email in it,
`npm run build` fails:

```text
[sermons] The YouTube playlist feed could not be read (Error: HTTP 503). The
build stops here, so that a site with no sermons is not deployed over one that
has them. Build again once https://www.youtube.com/feeds/videos.xml?… answers.
```

- **Why.** The build used to go on without the feed, and a build that ran
  while YouTube's feed was answering 503 deployed the home page and the
  Sermons page with no sermons on them. A failed build deploys nothing, so
  Cloudflare goes on serving the last site that built, which has them.
- **One failed read does not fail it.** Every read is tried three times, with
  pauses of 2 and 5 seconds, each try with a 10-second limit (20 for a
  graphic). The pauses are `RETRY_DELAYS_MS` in `src/data/feed.ts`; one more
  number there is one more try. A feed that fails all three fails the build,
  within about 40 seconds at the most.
- **Graphics fail it as the feeds do.** If any one of the newest email's
  announcement graphics cannot be downloaded (after the same three tries, so
  within about 70 seconds at the most) or prepared, the build fails and names
  each graphic that failed with its reason:

  ```text
  [announcements] 1 of the 5 announcement graphics in the newest church email
  (https://mailchi.mp/…) could not be downloaded or prepared:
  https://mcusercontent.com/….png (Error: HTTP 503). The build stops here, so
  that a site without the announcement graphics is not deployed over one that
  has them. No graphic is left out so that the others can be shown.
  ```

  A download that failed is usually back by the next build. A reason such as
  `not a supported image` or `… is not the size or shape of a graphic` is not
  an outage: a picture under the email's "ANNOUNCEMENTS" heading is not one
  the site can show (see `src/data/announcement-images.ts` for the limits),
  and every build fails until the email is changed or a newer one is sent.
- **So does a newest email with no announcement graphics.** The error says
  `has no announcement graphics`. Nothing is down, so building again does not
  help: every build fails, a push to `main` and the weekly rebuild included,
  and the site stays as it was last deployed, until the newest church email
  is one with graphics under an "ANNOUNCEMENTS" heading. The rules for what
  counts are at the top of `src/data/newsletter.ts`.
- **What to do.** Usually nothing but build again once the feed answers. A
  build that the rebuild Worker started for a new sermon or announcement is
  started again by its later runs (see "The loop guard" in its README). A
  build for a push to `main` is not, so a change merged while a feed is down
  is not live until the build is run again from the Cloudflare dashboard or
  by another push. If the error says the feed was read but has nothing in it
  that counts, the feed has changed, not gone down: see `sermonRecordings()`
  and `churchEmails()` in `src/data/feed-rules.ts`.
- **On your own machine**, a feed that is down is answered from the local
  cache (above) if an earlier build saved a copy, with a warning. Without a
  copy, or with `FEED_CACHE=off`, the build fails in the same way.
- **On GitHub**, the CI check (`.github/workflows/ci.yml`) builds the site
  with no cache, so it fails in the same way while a feed is down. Run it
  again; nothing is wrong with the pull request.

## Build

```bash
npm run build
npm run preview
```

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
A build that fails deploys nothing, and the last one that succeeded stays live.
That includes a build made while YouTube's or Mailchimp's feed is down, or
without the newest email's announcement graphics (see "When a feed is down").

A separate Worker in [`workers/monthly-rebuild/`](./workers/monthly-rebuild/)
rebuilds the site through a Workers Builds deploy hook, so build-time content
such as the newest announcement graphics, the latest sermon, upcoming Sunday dates,
and service times stays current. It runs on three schedules:

- **Every hour** it checks the YouTube and Mailchimp feeds against the live
  home page, and rebuilds only if the newest sermon recording or the newest
  announcement is not on the page yet. A new one normally appears within
  about an hour of being published. A feed that cannot be read is tried again
  a few times over the next minutes, not left for the next hour.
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
