# Repository Guidelines

## Leadership lists

- Keep the Directors, Elder/Elders, Deacons, and Ordained Deacons `people` arrays in `src/data/site.ts` alphabetized by displayed name (first name, then last name for ties), using English alphabetical order.
- Preserve this order when adding or changing names, and check each affected group before submitting. Keep the existing role order and pastor order unless explicitly asked to change them.

## Local feed cache

- The sermons and announcements on the home page, the Sermons page and the This Week page come from YouTube and Mailchimp when the site is built. On a developer's machine, `src/data/feed.ts` keeps what it reads in `node_modules/.cache/cceb-feeds/` (`src/data/feed-cache.ts`): a newsletter graphic is downloaded once, and a feed that cannot be read is answered from the last copy that could.
- Never commit downloaded feed data or graphics, as snapshots, fixtures or otherwise. The cache must stay in a folder that Git ignores.
- Production must stay live. The cache is off whenever `CI`, `WORKERS_CI` or `GITHUB_ACTIONS` is set (Cloudflare Workers Builds sets `CI` and `WORKERS_CI`). Do not weaken that rule, and do not move the cache into `node_modules/.astro`, which Workers Builds can keep between builds.
- A feed is always read live first. The cached copy is only for a read that failed, and says so with a warning.
- Read external data only through `fetchFeed` and `fetchFile` in `src/data/feed.ts`, never with `fetch` directly.
- `FEED_CACHE=off npm run build` builds without the cache, `rm -rf node_modules/.cache/cceb-feeds` clears it, and `npm test` covers its rules.

## Feed and graphic outages fail the build

- A build without either feed fails, on purpose. `readSermons` in `src/data/sermons.ts` and `readAnnouncements` in `src/data/announcements.ts` throw if their feed cannot be read, or is read and has no sermon recording or no church email in it. Workers Builds then deploys nothing and the last site stays live. A build that went on without the YouTube feed once deployed the site with no sermons.
- A build without the newest church email's announcement graphics fails in the same way. `readAnnouncements` also throws if that email has no announcement graphics to show, or if any one of them cannot be downloaded or prepared (`prepareImage` in `src/data/announcement-images.ts`). Do not leave a failed graphic out so that the others can be shown, and do not fall back to the list of recent emails.
- Do not catch those errors, in those files or in a page, and do not return an empty list or `null` in their place.
- The one graphic that is left out without failing a build is one that mentions the excluded name (`src/data/excluded-name.mjs`). If that leaves none, the build fails.
- `fetchFeed` and `fetchFile` try a failed read three times, with the pauses in `RETRY_DELAYS_MS` (`src/data/feed.ts`). Keep them short: they are for a feed that is down for a moment, and a real outage should fail the build soon. A test that makes a read fail passes its own `pause`, so that `npm test` never waits and never uses the network.

## Feed rules shared with the rebuild Worker

- `src/data/feed-rules.ts` holds what the site's build and the rebuild Worker (`workers/monthly-rebuild/`) must agree on: the two feeds' addresses, the Mailchimp account and audience ids, the church's time zone, and the rules that decide which sermon recordings and church emails count and which is the newest (`sermonRecordings` and `churchEmails`). Both import it. Change those rules there and nowhere else; never copy them into the Worker.
- The sermon feed is the YouTube feed of the church's public "Sunday Worship Service" playlist (`SERMON_FEED_URL`, a `playlist_id=` address), not the channel's feed (`channel_id=`), whose 15 or so places are shared with live streams and every other upload. The playlist feed is capped too: it holds the first 15 or so videos of the playlist, in the playlist's order. So `sermonRecordings` still keeps only videos titled as sermon recordings and sorts them by the service date in the title. Do not rely on the feed's order, and do not drop the title rule because the playlist holds only service recordings.
- Keep `feed-rules.ts`, `xml.ts` and `excluded-name.mjs` free of dependencies and of anything only a build has (`process`, the file system, `site.ts`), and write file extensions in their imports: the Worker bundles them and Node loads them directly for the tests.
- `decodeEntities` in `src/data/xml.ts` is the only decoder of HTML and XML character references. Do not write another.
- After changing any of these files, run `npm test`, then `npx wrangler deploy --dry-run` in `workers/monthly-rebuild/` to check that the Worker still bundles. The change reaches the Worker only when it is redeployed (`npx wrangler deploy` there), which merging to `main` does not do.
- The Worker looks for the newest sermon's YouTube video ID and the newest email's `mailchi.mp` link in the live home page's HTML. Keep both on the home page, the link as an `href` written exactly as the feed gives it.

## Links

- A link to another website (YouTube, Google Maps, Mailchimp, Church Center, Spotify, Instagram, a Google Form, another church) opens in a new tab. Write it with `src/components/ExternalLink.astro`, which adds `target="_blank"`, `rel="noopener noreferrer"` and a visually hidden " (opens in new tab)" at the end of the link's name. Do not write `target` or `rel` by hand.
- A link within the site stays in the same tab and is a plain `<a>`. That includes `/give` and the other redirects in `public/_redirects`, links to the site's own images, and `mailto:` links.
- Every link that opens a new tab must say so in its accessible name. Where the link's visible text already says it ("Opens Church Center in a new tab"), pass `notice={false}` so it is not said twice. A link named by `aria-label` must include "(opens in new tab)" in the label, because the label replaces the link's text (see the play control in `LatestSermon.astro`).
- Inside a container that scrolls sideways, give the link `relative`, so its hidden text scrolls with it (see `AnnouncementsCarousel.astro`).

## Button and link labels

- Buttons and calls to action are written in sentence case: "Plan your visit", "Get directions", "Join a group". Names keep their capitals: "Watch on YouTube", "Go to This Week".
- Page names in the header, the footer's Explore list and page titles are names, and keep their capitals: "This Week", "Plan Your Visit".

## Site copy and settings kept in one place

- `src/data/site.ts` holds the church's origin sentence (`origin`, and `storyOrigin` and `storyOriginShort` built from it), and the ambient clips with their captions (`clips`, and `sundayMoments` for the three Sunday steps on the home and Visit pages). Pages take them from there; do not retype them in a page.
- The Mailchimp account and audience ids are `MAILCHIMP_USER_ID` and `MAILCHIMP_AUDIENCE_ID` in `src/data/feed-rules.ts`.

## Video clips

- The ambient clips in `public/media/` are 1280×720, 30 fps, with no audio track, each as H.264 MP4 and VP9 WebM, with a `-poster.webp` of the first frame. They fill frames up to about 430 CSS px tall (the arches) or 980 CSS px wide (the Ministries header), so 720p is enough; do not commit 1080p clips or camera originals.
- Encode a new clip from its source with ffmpeg, keeping the aspect ratio and cropping nothing: `-an -vf scale=1280:720:flags=lanczos -pix_fmt yuv420p`, then `-c:v libx264 -preset veryslow -crf 24 -profile:v high -movflags +faststart` for the MP4, and `-c:v libvpx-vp9 -crf 34 -b:v 0 -deadline good -cpu-used 1` in two passes for the WebM. Strip metadata (`-map_metadata -1`).
- Compare frames with the source at the size they are shown before committing. Files in `/media/` are cached for 30 days, so rename a replaced clip if returning visitors must see it at once.

## Image assets

- Commit web-ready assets only. Keep camera originals, RAW files, and full-resolution source photos outside the repository, including its Git history.
- Inspect photos before processing. Bake the intended crop into the image file before resizing and encoding; do not use CSS cropping as a substitute for preparing the asset. Preserve the people at the edges and in the front row of group photos.
- Use deterministic image tools (such as Sharp) for cropping, resizing, and format conversion of real photographs. Preserve people's appearance; do not regenerate or retouch faces.
- Prefer WebP for photographs. Preserve SVG for vector artwork and use PNG when lossless detail or compatibility requires it.
- Size images for their largest intended display, allowing for high-density screens. Avoid upscaling. Aim for no more than 2800 pixels wide and less than 1 MiB per committed photo; use smaller sizes when practical. Document the reason if an asset needs to exceed these targets.
- Start with WebP quality 80–90, then inspect the result, especially faces and small details. Strip unnecessary metadata from published images.
- Use descriptive, lowercase, hyphenated filenames. Put optimized sources in `src/assets/` when using Astro's image pipeline; use `public/images/` for assets served directly at stable URLs. Do not commit generated `dist/` images.
- Use Astro's `Image` or `Picture` components for responsive sizes where appropriate. Provide accurate `sizes`, intrinsic dimensions, and meaningful alt text (or empty alt text for purely decorative images). Lazy-load below-the-fold images.
- Display prepared photos at their natural aspect ratio. Larger-photo links should also use optimized assets and preserve the intended crop.
- Before submitting image changes, inspect the final asset, run `npm run build` with the Node version in `.nvmrc`, and check generated image dimensions and file sizes. Confirm that only intended web assets are included in the diff.
