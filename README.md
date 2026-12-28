# christcentraleastbay.com

An [Astro 7](https://astro.build/) static site on
[Cloudflare Workers](https://developers.cloudflare.com/workers/) Static Assets.
How it works is written where it happens, in the comments of `src/data/` and
`src/components/`, and held in place by the tests. This file has only what the
code cannot say.

```bash
npm ci                           # Node 24, see .nvmrc
npm run dev
npm test                         # no network
npm run typecheck
npm run build && npm run check   # reads the YouTube and Mailchimp feeds
```

A topic gets a page of its own when it answers a question someone would search
for or be sent a link to; anchors are for sections within a page. Header links
only ever point at pages.

## What the church's volunteers need to keep doing

The site reads these when it is built. Nobody edits the site for them.

- **The YouTube playlist.** A recording reaches the site only if it is in the
  channel's public "Sunday Worship Service" playlist, and among the first 15
  or so videos of it: YouTube's feed of a playlist holds no more, in the
  playlist's order. Keep the newest recordings at the top.
- **YouTube titles.** A recording is a sermon only if its title starts with the
  service date and "Sunday Service": `2026-12-20 Sunday Service | Advent - Sent
  to bring us home`. What follows the `|` is shown as the sermon's title.
- **The weekly email.** The announcement graphics are the pictures under the
  email's "ANNOUNCEMENTS" heading. An email without that heading, or with no
  graphics under it, fails every build until a newer email is sent. Alt text
  written for a graphic in Mailchimp is its alt text on the site.
- **The Spotify playlist.** The worship team keeps the coming Sunday's four
  songs at the top. The This Week page says "top four"; change it there if
  that number changes.
- **Sister church.** Christ Central SF's times and address (`sisterChurch` in
  `src/data/site.ts`) were copied from christcentralsf.com by hand.
- **Service times.** The end times of the two services from January 31, 2027
  are placeholders until the church confirms them (`sundayScheduleChanges` in
  `src/data/site.ts`). `SITE_BUILD_DATE=2027-01-31 npm run build` previews
  the site as built on another day.

## When a build fails for a feed

A build needs both feeds and every announcement graphic in the newest email,
and fails without them, on purpose: a failed build deploys nothing, and the
site that is live keeps its sermons and announcements. A build that went on
without the YouTube feed once deployed a site with no sermons. A failed build
of `main` is posted to Slack, with the first error in its log, and so is the
first build that succeeds after it (see the rebuild Worker's README).

- **The feed could not be read** (`HTTP 503`). Every three hours the rebuild
  Worker checks the latest build of `main` and tries again if it failed.
  To try sooner, rerun the build from the Cloudflare dashboard once the feed
  answers. On GitHub, rerun the CI check for the pull request.
- **The feed was read and nothing in it counts**: the feed has changed. See
  `sermonRecordings()` and `churchEmails()` in `src/data/feed-rules.ts`.
- **`has no announcement graphics`, `not a supported image`**: nothing is down,
  and building again does not help. The newest email has to change, or a
  newer one be sent.

On your own machine a feed that is down is answered from
`node_modules/.cache/cceb-feeds/`, with a warning. To build exactly as
production does, as for a build you deploy by hand: `FEED_CACHE=off npm run build`.

## Cloudflare

Workers Builds is connected to this repository, with these settings in the
dashboard:

- **Build command**: `npm run build`
- **Production deploy command**: `npx wrangler deploy`
- **Non-production preview command**: `npx wrangler versions upload`

Pushes to `main` deploy; pull requests get preview URLs. The apex-to-`www` and
HTTP-to-HTTPS redirects are zone rules in the dashboard, not in this
repository. `/images/` and `/media/` are cached for 30 days
(`public/_headers`), so rename a replaced file if returning visitors must see
it at once.

Sunday sermon rebuilds run on demand after the YouTube upload finishes and
the recording is in the public playlist. A Sunday afternoon or evening build
also advances the Visit page's `.ics` files and structured data to next Sunday.

The Worker in [`workers/monthly-rebuild/`](./workers/monthly-rebuild/) has
three cron triggers. It always rebuilds the site on Wednesday afternoon
(2 PM PST, 3 PM PDT) for the email and on January 31 at 1 AM PST for the
change to two services.

Every three hours (`37 */3 * * *` UTC) it also checks Cloudflare's Builds API
and rebuilds only if the latest build of `main` failed. A successful build or
one still in progress needs no retry. The Worker is deployed by hand as
described in its README.
